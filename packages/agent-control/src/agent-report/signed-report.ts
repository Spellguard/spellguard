// SPDX-License-Identifier: Apache-2.0

/**
 * The signed agent report (#2279, internal design notes, "The
 * signed text"): one line of JSON the plugin builds for each commit report and
 * signs with its report key. Management checks the signature, compares the
 * text's commit facts with the report's body, and puts the exact text and the
 * signature in the commit statement, so a customer can check them offline.
 *
 * The server parses this text in `workers/services/agent-report/report-text.ts`.
 * The two are pinned together by `tests/unit/agent-report/agent-report.test.ts`.
 */

/** The report text's own kind and format. */
export const AGENT_REPORT_KIND = 'agent-commit-report';
export const AGENT_REPORT_FORMAT = 1;

/**
 * Bytes signed before the text. The prefix keeps a report signature from being
 * taken for a key proof, or the reverse.
 */
export const AGENT_REPORT_SIGNING_PREFIX =
  'spellguard agent commit report v1\n';

/** Bytes signed before the public key in a registration's proof. */
export const REPORT_KEY_PROOF_PREFIX = 'spellguard report key v1\n';

/** A model the plugin can name. Anything else goes out as `unrecognized`. */
export const AGENT_REPORT_MODEL_PATTERN = /^[A-Za-z0-9._:/@[\]-]{1,128}$/;
/** A permission value the plugin can name. */
export const AGENT_REPORT_PERMISSION_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
/** A framework or plugin version. */
export const AGENT_REPORT_VERSION_PATTERN = /^[A-Za-z0-9._+-]{1,64}$/;
/** A configuration source's role name. */
export const AGENT_REPORT_SOURCE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export const UNRECOGNIZED = 'unrecognized';

/** Where a stated value came from. */
export type AgentReportValueSource = 'hook' | 'environment' | 'settings';

/** The coding-agent plugins that sign commit reports. */
export const AGENT_REPORT_PLUGINS = [
  'claude_code',
  'codex',
  'grok_build',
  'oh_my_pi',
  'copilot',
] as const;
export type AgentReportPlugin = (typeof AGENT_REPORT_PLUGINS)[number];

export function isAgentReportPlugin(
  value: unknown,
): value is AgentReportPlugin {
  return (
    typeof value === 'string' &&
    (AGENT_REPORT_PLUGINS as readonly string[]).includes(value)
  );
}
export type AgentReportArrival = 'made' | 'replayed' | 'pulled' | 'unknown';

export interface AgentReportModel {
  value: string;
  source: AgentReportValueSource;
}

export interface AgentReportPermissions {
  /** Claude Code's permission mode, or the mode Codex's hook states. */
  mode: string | null;
  /** Codex's `approval_policy`. */
  approval_policy: string | null;
  /** Codex's `sandbox_mode`. */
  sandbox_mode: string | null;
  source: AgentReportValueSource;
}

export interface AgentReportConfiguration {
  format: number;
  digest: string;
  sources: Record<string, string | null>;
}

/** Everything the signed text states. */
export interface AgentReportInput {
  /** The agent's UUID, lowercase. */
  agentId: string;
  plugin: AgentReportPlugin;
  /** The report key's fingerprint, or null when the plugin has no key. */
  keyFingerprint: string | null;
  /** Omitting the host preserves existing GitHub.com report bytes. */
  repositoryHost?: 'github.com' | 'gitlab.com';
  repoFullName: string;
  /** The commit SHA, any case: stated lowercase. */
  commitSha: string;
  /** As the report body states it, or null when it sends none. */
  arrival: AgentReportArrival | null;
  /** The body's attribution counts, or null when it has none. */
  attribution: {
    agentAttributedLines: number;
    totalChangedLines: number;
    files: number;
  } | null;
  frameworkVersion: string | null;
  pluginVersion: string | null;
  model: AgentReportModel | null;
  permissions: AgentReportPermissions | null;
  configuration: AgentReportConfiguration;
}

function bounded(value: string | null, pattern: RegExp): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return pattern.test(trimmed) ? trimmed : UNRECOGNIZED;
}

/**
 * The exact text the plugin signs: `JSON.stringify` over a fixed object, its
 * members in this order. No time and no nonce, so the same report gives the
 * same bytes and a repeat writes no second statement.
 *
 * Only values a statement may hold in the clear (D3): no branch, session id,
 * path, message or diff.
 */
export function agentReportText(input: AgentReportInput): string {
  const model =
    input.model === null
      ? null
      : {
          value: bounded(input.model.value, AGENT_REPORT_MODEL_PATTERN),
          source: input.model.source,
        };
  const permissions =
    input.permissions === null
      ? null
      : {
          mode: bounded(
            input.permissions.mode,
            AGENT_REPORT_PERMISSION_PATTERN,
          ),
          approval_policy: bounded(
            input.permissions.approval_policy,
            AGENT_REPORT_PERMISSION_PATTERN,
          ),
          sandbox_mode: bounded(
            input.permissions.sandbox_mode,
            AGENT_REPORT_PERMISSION_PATTERN,
          ),
          source: input.permissions.source,
        };
  const normalizedPermissions =
    permissions &&
    permissions.mode === null &&
    permissions.approval_policy === null &&
    permissions.sandbox_mode === null
      ? null
      : permissions;
  const sources: Record<string, string | null> = {};
  for (const name of Object.keys(input.configuration.sources).sort()) {
    if (!AGENT_REPORT_SOURCE_PATTERN.test(name)) continue;
    sources[name] = input.configuration.sources[name];
  }
  const text = {
    kind: AGENT_REPORT_KIND,
    format: AGENT_REPORT_FORMAT,
    agent: input.agentId.toLowerCase(),
    plugin: input.plugin,
    key: input.keyFingerprint,
    repository: {
      host: input.repositoryHost ?? 'github.com',
      name: input.repoFullName.toLowerCase(),
    },
    commit: input.commitSha.toLowerCase(),
    arrival: input.arrival,
    attribution:
      input.attribution === null
        ? null
        : {
            agent_attributed_lines: input.attribution.agentAttributedLines,
            total_changed_lines: input.attribution.totalChangedLines,
            files: input.attribution.files,
          },
    framework_version: bounded(
      input.frameworkVersion,
      AGENT_REPORT_VERSION_PATTERN,
    ),
    plugin_version: bounded(input.pluginVersion, AGENT_REPORT_VERSION_PATTERN),
    model: model?.value === null ? null : model,
    permissions: normalizedPermissions,
    configuration: {
      format: input.configuration.format,
      digest: input.configuration.digest,
      sources,
    },
  };
  return JSON.stringify(text);
}

/** The bytes a report signature covers. */
export function agentReportSigningBytes(text: string): Buffer {
  return Buffer.from(`${AGENT_REPORT_SIGNING_PREFIX}${text}`, 'utf8');
}

/** The bytes a registration's proof of possession covers. */
export function reportKeyProofBytes(publicKeyB64url: string): Buffer {
  return Buffer.from(`${REPORT_KEY_PROOF_PREFIX}${publicKeyB64url}`, 'utf8');
}

/** The request body's `agent_report` member. */
export interface AgentReportBody {
  text: string;
  /** base64url Ed25519 signature, or absent when the plugin has no key. */
  signature?: string;
}
