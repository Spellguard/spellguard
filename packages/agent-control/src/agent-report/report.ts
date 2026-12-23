// SPDX-License-Identifier: Apache-2.0

/**
 * Building and signing the agent report for one commit, and registering the
 * report key (#2279, internal design notes).
 *
 * Each plugin passes a `FrameworkReportProfile`: how its framework names its
 * binary, where its configuration lives and which settings state the model and
 * the permission mode. Everything else is shared here, so Claude Code and Codex
 * sign the same way.
 */

import { homedir } from 'node:os';
import { createManagementClient } from '../management-client';
import {
  type CanonicalOptions,
  type ConfigurationSource,
  configurationDigest,
} from './canonical';
import { frameworkVersion } from './framework-version';
import {
  type HookStatedValues,
  hookStatedValues,
  readHookStatedValues,
  recordHookStatedValues,
} from './hook-stated';
import {
  type ReportKey,
  type ReportKeyState,
  deleteReportKey,
  loadOrCreateReportKey,
  readReportKey,
  readReportKeyState,
  reportKeyProof,
  signAgentReport,
  writeOwnerOnlyFileAtomic,
  writeReportKeyState,
} from './report-key';
import {
  type AgentReportArrival,
  type AgentReportBody,
  type AgentReportModel,
  type AgentReportPermissions,
  type AgentReportPlugin,
  agentReportText,
} from './signed-report';

/** The settings a framework states for the model and permissions. */
export interface SettingsPermissions {
  mode: string | null;
  approval_policy: string | null;
  sandbox_mode: string | null;
}

/** What a plugin tells the shared code about its framework. */
export interface FrameworkReportProfile {
  plugin: AgentReportPlugin;
  /** The framework's name in the configuration digest. */
  framework: string;
  /** The framework's command, for `--version`. */
  binary: string;
  /**
   * Every configuration source role the framework defines, each parsed, or
   * `null` when absent, or `'unreadable'`. `repoRoot` is null outside a
   * checkout.
   */
  readSources(input: {
    repoRoot: string | null;
    home: string;
    env: NodeJS.ProcessEnv;
  }): Record<string, ConfigurationSource>;
  canonicalOptions?: Record<string, CanonicalOptions>;
  /** The model the parsed sources state, by the framework's precedence. */
  settingsModel(sources: Record<string, ConfigurationSource>): string | null;
  /** The permissions the parsed sources state. */
  settingsPermissions(
    sources: Record<string, ConfigurationSource>,
  ): SettingsPermissions | null;
  /** The model the environment states, if the framework reads one. */
  environmentModel(env: NodeJS.ProcessEnv): string | null;
  /** The plugin's own version, from its manifest. */
  pluginVersion(): string | null;
}

/** The commit facts the report repeats from its body. */
export interface AgentReportCommit {
  /** Omitting the host preserves existing GitHub.com report bytes. */
  repositoryHost?: 'github.com' | 'gitlab.com';
  repoFullName: string;
  commitSha: string;
  arrival: AgentReportArrival | null;
  attribution: {
    agentAttributedLines: number;
    totalChangedLines: number;
    files: number;
  } | null;
}

const LAST_CONFIGURATION_FILE = 'last-configuration.json';

function keepLastConfiguration(
  configDir: string,
  canonical: Record<string, string | null>,
): void {
  try {
    writeOwnerOnlyFileAtomic(
      configDir,
      LAST_CONFIGURATION_FILE,
      `${JSON.stringify(canonical, null, 2)}\n`,
    );
  } catch {
    // Kept for a person to read; the report doesn't depend on it.
  }
}

function modelOf(
  stated: HookStatedValues,
  profile: FrameworkReportProfile,
  env: NodeJS.ProcessEnv,
  sources: Record<string, ConfigurationSource>,
): AgentReportModel | null {
  if (stated.model) return { value: stated.model, source: 'hook' };
  const fromEnv = profile.environmentModel(env);
  if (fromEnv) return { value: fromEnv, source: 'environment' };
  const fromSettings = profile.settingsModel(sources);
  if (fromSettings) return { value: fromSettings, source: 'settings' };
  return null;
}

function permissionsOf(
  stated: HookStatedValues,
  profile: FrameworkReportProfile,
  sources: Record<string, ConfigurationSource>,
): AgentReportPermissions | null {
  const settings = profile.settingsPermissions(sources);
  if (stated.permissionMode) {
    return {
      mode: stated.permissionMode,
      approval_policy: settings?.approval_policy ?? null,
      sandbox_mode: settings?.sandbox_mode ?? null,
      source: 'hook',
    };
  }
  if (
    settings &&
    (settings.mode !== null ||
      settings.approval_policy !== null ||
      settings.sandbox_mode !== null)
  ) {
    return { ...settings, source: 'settings' };
  }
  return null;
}

/** The key to sign with: the file's key unless Management retired it. */
function signingKey(configDir: string, agentId: string): ReportKey | null {
  let key: ReportKey | null;
  try {
    key = readReportKey(configDir);
  } catch {
    return null;
  }
  if (!key || key.agentId.toLowerCase() !== agentId.toLowerCase()) return null;
  const state = readReportKeyState(configDir);
  if (
    state &&
    state.fingerprint === key.fingerprint &&
    state.state === 'retired'
  ) {
    return null;
  }
  return key;
}

/**
 * The `agent_report` member for one commit report: the text, and its
 * signature when the plugin has a key. Reads the configuration, never sends
 * it; only digests go in the text.
 */
export async function buildAgentReport(input: {
  profile: FrameworkReportProfile;
  configDir: string;
  agentId: string;
  sessionId: string | null;
  commit: AgentReportCommit;
  /** The checkout's top level, or null when unknown. */
  repoRoot: string | null;
  /** What this hook's own input states, if it is a hook. */
  hookStated?: HookStatedValues;
  env?: NodeJS.ProcessEnv;
  home?: string;
}): Promise<AgentReportBody> {
  const env = input.env ?? process.env;
  const home = input.home ?? homedir();
  const { profile } = input;
  if (input.hookStated) {
    recordHookStatedValues(input.configDir, input.sessionId, input.hookStated);
  }
  const session = readHookStatedValues(input.configDir, input.sessionId);
  const stated: HookStatedValues = {
    model: input.hookStated?.model ?? session.model,
    permissionMode: input.hookStated?.permissionMode ?? session.permissionMode,
  };

  const sources = profile.readSources({ repoRoot: input.repoRoot, home, env });
  const configuration = configurationDigest({
    framework: profile.framework,
    sources,
    paths: { home, repo: input.repoRoot },
    options: profile.canonicalOptions,
  });
  keepLastConfiguration(input.configDir, configuration.canonical);

  const key = signingKey(input.configDir, input.agentId);
  const text = agentReportText({
    agentId: input.agentId,
    plugin: profile.plugin,
    keyFingerprint: key?.fingerprint ?? null,
    repositoryHost: input.commit.repositoryHost,
    repoFullName: input.commit.repoFullName,
    commitSha: input.commit.commitSha,
    arrival: input.commit.arrival,
    attribution: input.commit.attribution,
    frameworkVersion: await frameworkVersion({
      binary: profile.binary,
      cacheDir: input.configDir,
      pathValue: env.PATH,
    }),
    pluginVersion: profile.pluginVersion(),
    model: modelOf(stated, profile, env, sources),
    permissions: permissionsOf(stated, profile, sources),
    configuration: {
      format: configuration.format,
      digest: configuration.digest,
      sources: configuration.sources,
    },
  });
  return key ? { text, signature: signAgentReport(key, text) } : { text };
}

/** What registering the key came to. */
export type ReportKeyOutcome =
  | { ok: true; fingerprint: string; state: ReportKeyState }
  | { ok: false; reason: string; status?: number };

async function postRegistration(input: {
  key: ReportKey;
  baseUrl: string;
  agentId: string;
  agentSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | { ok: true; state: ReportKeyState; fingerprint: string }
  | { ok: false; status?: number; code?: string }
> {
  const client = createManagementClient({
    baseUrl: input.baseUrl,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    fetchImpl: input.fetchImpl,
  });
  try {
    const { data, error, response } = await client.POST(
      '/agents/self/report-keys',
      {
        body: {
          plugin: input.key.plugin,
          public_key: input.key.publicKey,
          proof: reportKeyProof(input.key),
        },
      },
    );
    if (data)
      return { ok: true, state: data.state, fingerprint: data.fingerprint };
    const code = (error as { error?: { code?: string } } | undefined)?.error
      ?.code;
    return { ok: false, status: response.status, code };
  } catch {
    return { ok: false };
  }
}

/**
 * Make the report key if there is none and register it with Management. A
 * registration already answered for this key and this Management origin is
 * not sent again unless `force` is set; the session start forces it, so a key
 * a person retired is noticed at the next session. A key Management says is
 * retired is deleted and a new one made and registered, once.
 *
 * Never throws: a key that can't be made or registered leaves the plugin
 * sending unsigned reports, as before this change.
 */
export async function ensureReportKey(input: {
  configDir: string;
  agentId: string;
  agentSecret: string;
  baseUrl: string;
  plugin: AgentReportPlugin;
  force?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): Promise<ReportKeyOutcome> {
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const key = loadOrCreateReportKey({
        configDir: input.configDir,
        agentId: input.agentId,
        plugin: input.plugin,
        now: input.now,
      });
      const known = readReportKeyState(input.configDir);
      if (
        !input.force &&
        known &&
        known.fingerprint === key.fingerprint &&
        known.baseUrl === input.baseUrl &&
        known.state !== 'retired'
      ) {
        return { ok: true, fingerprint: key.fingerprint, state: known.state };
      }
      const answer = await postRegistration({ ...input, key });
      if (answer.ok) {
        writeReportKeyState(input.configDir, {
          fingerprint: key.fingerprint,
          state: answer.state,
          baseUrl: input.baseUrl,
          at: (input.now?.() ?? new Date()).toISOString(),
        });
        return { ok: true, fingerprint: key.fingerprint, state: answer.state };
      }
      if (answer.status === 409 && answer.code === 'report_key_retired') {
        deleteReportKey(input.configDir);
        continue;
      }
      return {
        ok: false,
        reason: answer.code ?? 'registration_failed',
        status: answer.status,
      };
    }
    return { ok: false, reason: 'report_key_retired' };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'report_key_failed',
    };
  }
}

/**
 * The session start's part (#2279): record what the SessionStart input states
 * for the session (the model, the permission mode), ask the framework for its
 * version once so commits don't wait on it, and register the report key,
 * forced, so a key a person retired is replaced at the next session. Bounded
 * by `timeoutMs` (default 8 s) and never throws: a session never waits on the
 * report key or fails because of it.
 */
export async function startAgentReportSession(input: {
  /** The SessionStart hook's stdin, as received. */
  hookInput: string;
  configDir: string;
  plugin: AgentReportPlugin;
  binary: string;
  identity: { agentId: string; agentSecret: string; baseUrl: string } | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ReportKeyOutcome | null> {
  let sessionId: string | null = null;
  try {
    const parsed = JSON.parse(input.hookInput) as unknown;
    if (parsed && typeof parsed === 'object') {
      const id = (parsed as { session_id?: unknown }).session_id;
      if (typeof id === 'string' && id.length > 0) sessionId = id;
      recordHookStatedValues(
        input.configDir,
        sessionId,
        hookStatedValues(parsed),
      );
    }
  } catch {
    // Not JSON: nothing stated.
  }
  const work = (async (): Promise<ReportKeyOutcome | null> => {
    await frameworkVersion({
      binary: input.binary,
      cacheDir: input.configDir,
    }).catch(() => null);
    if (!input.identity) return null;
    return ensureReportKey({
      configDir: input.configDir,
      agentId: input.identity.agentId,
      agentSecret: input.identity.agentSecret,
      baseUrl: input.identity.baseUrl,
      plugin: input.plugin,
      force: true,
      fetchImpl: input.fetchImpl,
    });
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), input.timeoutMs ?? 8000);
    timer.unref?.();
  });
  try {
    return await Promise.race([work.catch(() => null), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
