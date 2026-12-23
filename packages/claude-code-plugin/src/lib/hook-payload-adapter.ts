// SPDX-License-Identifier: Apache-2.0

// Adapter that translates a raw Claude Code hook payload (snake_case fields
// over stdin) into the camelCase input shape the plugin's
// runPreToolUse / runPostToolUse functions expect, merging in the
// per-agent credentials persisted at `~/.config/spellguard/config.json`.
//
// Why this exists: Claude Code's hook runtime sends payloads like
//   { session_id, cwd, tool_name, tool_input, ... }
// but the plugin's typed `PreToolUseInput` / `PostToolUseInput` use camelCase
// (`toolName`, `toolInput`, `clientSessionId`) AND require additional
// credential fields (`agentId`, `scopedTokenId`, `agentSecret`, `endpoint`)
// that Claude Code can't know about — those live in the plugin's own
// on-disk config. Without this adapter, the bin scripts passed the raw
// snake_case payload straight to the typed function, so
// `input.toolName === 'Edit'` was always false and the hook silently no-op'd
// on every invocation.

import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  type CommandGithubPush,
  type CommandGithubTargets,
  attributeCommandGithubTargets,
  commandMutatesGithub,
  hasExplicitGithubMutationTarget,
} from '@spellguard/coding-agent-core/lib/github-command-target';
import {
  powerShellRisk,
  readShellCommand,
  shellExecutionDirectoryOf,
} from '@spellguard/coding-agent-core/lib/shell-tool';
import { isClaudeCodeShellTool } from './claude-code-shell-tools';
import {
  type SpellguardConfig,
  defaultConfigDir,
  readConfig,
} from './config-store';
import {
  type GithubCredentialState,
  resolveActiveGithubGrantCredential,
  resolveLegacyGithubCredential,
} from './github-grant-generation';

export interface ClaudeCodeHookPayload {
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  // PostToolUse carries `duration_ms` (the tool call's wall-clock time). The
  // Bash-edit capture uses it as a FALLBACK window source.
  duration_ms?: number;
  // Shared by PreToolUse and PostToolUse for the same tool call — used to hand
  // off the command's start time from Pre to Post (bash-command-timing).
  tool_use_id?: string;
  // PostToolUse's tool result. For Write it carries `originalFile`, the file's
  // content before the write, which is the baseline for the lines the write
  // added (#2087). Its shape is the tool's and may change; read defensively.
  tool_response?: unknown;
  // Other fields (transcript_path, permission_mode, hook_event_name) are not
  // consumed by the plugin's observation path and are intentionally ignored.
}

export interface AdaptedHookInput {
  toolName: string;
  /**
   * For shell calls (any tool carrying a `tool_input.command`, see
   * `shell-tool.ts`) we wrap the whole command line in a single-element array.
   * The plugin's downstream code (`detectGitOp`, `runPreToolUse`) joins this
   * back with `' '`, so a one-element array round-trips the original command
   * verbatim. For other tools this is empty; the typed input still has a
   * non-undefined value.
   */
  toolArgs: string[];
  cwd: string;
  remoteUrl?: string;
  agentId: string;
  scopedTokenId: string;
  /**
   * @deprecated Derived from `githubCredentialState`; kept so callers that
   * predate the five-state representation keep working. True for `available`
   * AND `expired` — an expired grant still has a scoped token id, and the
   * refresh that replaces it only happens if git is allowed to run.
   */
  localCredentialAvailable: boolean;
  /**
   * True when the local plugin config has `revoked: true` (#2280), so the
   * blocked-push report can distinguish `revoked_on_machine` from
   * `credential_unavailable`.
   */
  localConfigRevoked: boolean;
  /** The authoritative credential answer for this command's GitHub targets. */
  githubCredentialState: GithubCredentialState;
  /**
   * Why attribution failed, when `githubCredentialState` is `unattributed`.
   * Surfaced verbatim in the hook's block message so the operator is told what
   * could not be attributed instead of being sent after a phantom credential.
   */
  githubTargetReason?: string;
  /**
   * `execution-directory-missing` when a non-Claude-Code shell tool runs a
   * GitHub mutation without saying where it runs or naming its target.
   */
  githubTargetContext: 'resolved' | 'execution-directory-missing';
  /**
   * Why Spellguard cannot read this known shell tool's command, worded for the
   * block (#2073, #2185); absent when it can.
   */
  unreadableShellCommand?: string;
  /**
   * Each `git push` the command runs, for the push secret scan (#2277) and
   * blocked push reports (#2280). Set whenever attribution resolved pushes,
   * each tagged with its own credential state.
   */
  githubPushes?: Array<
    CommandGithubPush & { credentialState?: GithubCredentialState }
  >;
  agentSecret: string;
  clientSessionId: string;
  /** Full `${spellguardBaseUrl}/v1/observations` URL. */
  endpoint: string;
  toolInput: Record<string, unknown>;
  /** PostToolUse's tool result, as the host sent it. */
  toolResponse?: unknown;
  /** PostToolUse tool-call wall-clock time (fallback window source). */
  durationMs?: number;
  /** Tool-use id shared by Pre/Post — keys the command-start timing handoff. */
  toolUseId?: string;
  /** Pass-through of the resolved plugin config (for hooks that need extras). */
  pluginConfig: SpellguardConfig;
}

export interface AdaptHookPayloadOptions {
  /** Test seam: override the config reader. */
  readConfigImpl?: typeof readConfig;
  /** Test seam: override the git-remote probe. */
  execImpl?: (cmd: string, opts: { cwd: string; encoding: 'utf8' }) => string;
  /** Test seam: override the framework credential directory. */
  configDir?: string;
}

interface ResolvedGithubCredential {
  state: GithubCredentialState;
  scopedTokenId: string;
}

/** Resolve one GitHub remote: V5 authority first, legacy V4 only when absent. */
function resolveOneRemote(
  config: SpellguardConfig,
  configDir: string,
  remoteUrl: string,
): ResolvedGithubCredential {
  const v5 = resolveActiveGithubGrantCredential(
    configDir,
    remoteUrl,
    config.agentId,
  );
  if (v5.state === 'available' || v5.state === 'expired') {
    return { state: v5.state, scopedTokenId: v5.scopedTokenId };
  }
  if (v5.state !== 'absent') return { state: v5.state, scopedTokenId: '' };
  const v4 = resolveLegacyGithubCredential(config, configDir, remoteUrl);
  return v4.state === 'available'
    ? { state: 'available', scopedTokenId: v4.scopedTokenId }
    : { state: 'absent', scopedTokenId: '' };
}

function blocks(state: GithubCredentialState): boolean {
  return (
    state === 'absent' || state === 'unavailable' || state === 'unattributed'
  );
}

/**
 * Resolve the credential answer for EVERY GitHub target this command mutates.
 * One unresolvable target blocks the whole command — a chain that pushes to two
 * repositories needs a grant for both — while the scoped token id reported for
 * the observation stays the one the observed remote belongs to.
 */
function resolveGithubCredential(
  config: SpellguardConfig,
  configDir: string,
  targets: CommandGithubTargets,
  remoteUrl: string | undefined,
): ResolvedGithubCredential {
  if (config.revoked) return { state: 'unavailable', scopedTokenId: '' };
  if (targets.state === 'unattributed') {
    return { state: 'unattributed', scopedTokenId: '' };
  }
  const remotes =
    targets.state === 'resolved'
      ? targets.remoteUrls
      : remoteUrl
        ? [remoteUrl]
        : [];
  if (remotes.length === 0) return { state: 'unattributed', scopedTokenId: '' };
  const resolved = remotes.map((url) =>
    resolveOneRemote(config, configDir, url),
  );
  const blocking = resolved.find((entry) => blocks(entry.state));
  if (blocking) return { state: blocking.state, scopedTokenId: '' };
  return resolved[0];
}

/**
 * Where a shell call runs. Claude Code's own shell tools run in the session
 * directory its payload reports as `cwd`. Another host's shell tool may run
 * somewhere else: Grok Build names the directory in
 * `tool_input.working_directory`, and that directory, not the session's, is
 * what the push targets. A host that names no directory gives no reliable
 * target, so a GitHub mutation from it must name its target explicitly
 * (`git -C /abs …`, `cd /abs && …`, `gh … --repo OWNER/REPO`), the rule Codex
 * already follows.
 */
function shellExecutionCwd(
  toolName: string,
  toolInput: Record<string, unknown>,
  toolArgs: string[],
  sessionCwd: string,
): { cwd: string; missingExecutionCwd: boolean } {
  // Claude Code's own shell tools run where the payload `cwd` says. Their tool
  // input never names a directory, so a directory field there is not trusted.
  // The parser reads PowerShell as a POSIX shell: a PowerShell command that
  // may move the shell trusts no directory and gets the explicit-target rule,
  // and one that may set git's environment is never attributed.
  const risk = powerShellRisk(toolName, toolArgs);
  const trusted = isClaudeCodeShellTool(toolName) && risk === 'none';
  if (toolArgs.length === 0 || trusted) {
    return { cwd: sessionCwd, missingExecutionCwd: false };
  }
  const directory = shellExecutionDirectoryOf(toolInput);
  if (directory.kind === 'named' && risk === 'none') {
    return {
      cwd: resolve(sessionCwd, directory.path),
      missingExecutionCwd: false,
    };
  }
  // No directory, or several that disagree: the session directory is a guess.
  const explicit =
    risk !== 'git-environment' &&
    hasExplicitGithubMutationTarget(toolArgs, sessionCwd);
  return {
    cwd: sessionCwd,
    missingExecutionCwd: commandMutatesGithub(toolArgs) && !explicit,
  };
}

/**
 * The command's GitHub target and the credential answer for it. A mutation
 * whose execution directory is unknown is `unattributed` without attempting
 * attribution, since the session directory would be a guess.
 */
function resolveGithubTarget(args: {
  config: SpellguardConfig;
  configDir: string;
  toolName: string;
  toolArgs: string[];
  cwd: string;
  exec: NonNullable<AdaptHookPayloadOptions['execImpl']>;
  missingExecutionCwd: boolean;
}): {
  remoteUrl?: string;
  credential: ResolvedGithubCredential;
  reason?: string;
  pushes?: Array<
    CommandGithubPush & { credentialState?: GithubCredentialState }
  >;
} {
  if (args.missingExecutionCwd) {
    return {
      credential: { state: 'unattributed', scopedTokenId: '' },
      reason:
        'the host did not say which directory the command runs in, or the command moves the shell or sets git environment in a way Spellguard does not follow',
    };
  }
  const attribution = attributeCommandGithubTargets(
    args.toolName,
    args.toolArgs,
    args.cwd,
    args.exec,
  );
  return {
    remoteUrl: attribution.remoteUrl,
    credential: resolveGithubCredential(
      args.config,
      args.configDir,
      attribution.targets,
      attribution.remoteUrl,
    ),
    reason:
      attribution.targets.state === 'unattributed'
        ? attribution.targets.reason
        : undefined,
    pushes: attribution.pushes?.map((push) => ({
      ...push,
      credentialState: args.config.revoked
        ? ('unavailable' as const)
        : resolveOneRemote(args.config, args.configDir, push.remoteUrl).state,
    })),
  };
}

/**
 * Returns the adapted input, or `null` if the plugin is unconfigured (no
 * `~/.config/spellguard/config.json` yet) or its config can't be read.
 * Caller treats `null` as "skip silently" — the plugin can't usefully
 * observe anything without credentials.
 */
export function adaptHookPayload(
  payload: ClaudeCodeHookPayload,
  opts: AdaptHookPayloadOptions = {},
): AdaptedHookInput | null {
  const reader = opts.readConfigImpl ?? readConfig;
  const { config } = reader();
  if (!config) return null;

  const toolName = payload.tool_name ?? '';
  const sessionCwd = payload.cwd ?? process.cwd();
  const toolInput = payload.tool_input ?? {};

  // A shell call is any call carrying a command line, whatever the host names
  // its shell tool: Grok Build sends `Shell` and Devin Desktop `exec`. Reading
  // only `Bash` left those hosts' pushes ungated (#2073).
  const shell = readShellCommand(toolName, toolInput);
  const toolArgs = shell.kind === 'command' ? [shell.command] : [];
  const { cwd, missingExecutionCwd } = shellExecutionCwd(
    toolName,
    toolInput,
    toolArgs,
    sessionCwd,
  );

  const exec =
    opts.execImpl ??
    ((c: string, o: { cwd: string; encoding: 'utf8' }) =>
      execSync(c, o).toString());

  const { remoteUrl, credential, reason, pushes } = resolveGithubTarget({
    config,
    configDir: opts.configDir ?? defaultConfigDir(),
    toolName,
    toolArgs,
    cwd,
    exec,
    missingExecutionCwd,
  });
  // Keep readable-but-unusable states flowing to PreToolUse so mutation is
  // denied locally before an empty scoped token id can reach the server. An
  // EXPIRED grant is not one of them: it still identifies the credential the
  // pull-on-use refresh supersedes, and blocking it made that refresh
  // unreachable from inside a coding-agent session (#781).
  const localCredentialAvailable = !blocks(credential.state);

  const baseUrl = config.spellguardBaseUrl.replace(/\/$/, '');

  return {
    toolName,
    toolArgs,
    cwd,
    remoteUrl,
    agentId: config.agentId,
    scopedTokenId: credential.scopedTokenId,
    localCredentialAvailable,
    localConfigRevoked: Boolean(config.revoked),
    githubCredentialState: credential.state,
    githubTargetReason: reason,
    githubTargetContext: missingExecutionCwd
      ? 'execution-directory-missing'
      : 'resolved',
    unreadableShellCommand:
      shell.kind === 'unreadable' ? shell.message : undefined,
    githubPushes: pushes && pushes.length > 0 ? pushes : undefined,
    agentSecret: config.agentSecret,
    clientSessionId: payload.session_id ?? '',
    endpoint: `${baseUrl}/v1/observations`,
    toolInput,
    toolResponse: payload.tool_response,
    durationMs:
      typeof payload.duration_ms === 'number' ? payload.duration_ms : undefined,
    toolUseId:
      typeof payload.tool_use_id === 'string' ? payload.tool_use_id : undefined,
    pluginConfig: config,
  };
}
