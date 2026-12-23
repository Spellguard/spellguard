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
  type ShellCommandRead,
  powerShellRisk,
  readShellCommand,
  shellExecutionDirectoryOf,
} from '@spellguard/coding-agent-core/lib/shell-tool';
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
  // Other fields (transcript_path, permission_mode, hook_event_name,
  // tool_response) are not consumed by the plugin's observation path and are
  // intentionally ignored here.
}

export interface AdaptedHookInput {
  toolName: string;
  /**
   * For shell calls (any tool carrying a `tool_input.command`, see
   * `shell-tool.ts`) we wrap the whole command line in a single-element array.
   * The plugin's downstream code (`detectGitOp`, `runPreToolUse`) joins this
   * back with `' '`, so a one-element array round-trips the original command
   * verbatim. `apply_patch` carries its patch text here instead, for
   * PostToolUse edit attribution; it is never read as a shell command. For
   * other tools this is empty; the typed input still has a non-undefined value.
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
 * Whether a GitHub mutation's directory is unknown, so it must name its
 * target. A named directory is where the call starts; a PowerShell command
 * that may move from it, in a grammar the parser does not read, counts as
 * naming none, and one that may set git's environment is never attributed.
 */
function executionDirectoryMissing(
  toolName: string,
  toolArgs: string[],
  hasExecutionCwd: boolean,
  sessionCwd: string,
): boolean {
  if (!commandMutatesGithub(toolArgs)) return false;
  const risk = powerShellRisk(toolName, toolArgs);
  if (risk === 'git-environment') return true;
  if (hasExecutionCwd && risk === 'none') return false;
  return !hasExplicitGithubMutationTarget(toolArgs, sessionCwd);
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
  // Several directory fields that disagree count as none: which one Codex
  // used is unknown, so the session directory is not a reliable target.
  const executionDirectory = shellExecutionDirectoryOf(toolInput);
  const hasExecutionCwd = executionDirectory.kind === 'named';
  const cwd =
    executionDirectory.kind === 'named'
      ? resolve(sessionCwd, executionDirectory.path)
      : sessionCwd;

  const shell = readShellCommand(toolName, toolInput);
  const toolArgs = commandArgForTool(toolName, toolInput, shell);

  const exec =
    opts.execImpl ??
    ((c: string, o: { cwd: string; encoding: 'utf8' }) =>
      execSync(c, o).toString());

  const missingExecutionCwd = executionDirectoryMissing(
    toolName,
    toolArgs,
    hasExecutionCwd,
    sessionCwd,
  );
  const attribution = missingExecutionCwd
    ? undefined
    : attributeCommandGithubTargets(toolName, toolArgs, cwd, exec);
  const remoteUrl = attribution?.remoteUrl;

  const configDir = opts.configDir ?? defaultConfigDir();
  const credential: ResolvedGithubCredential = attribution
    ? resolveGithubCredential(config, configDir, attribution.targets, remoteUrl)
    : { state: 'unattributed', scopedTokenId: '' };
  const pushes = attribution?.pushes?.map((push) => ({
    ...push,
    credentialState: config.revoked
      ? ('unavailable' as const)
      : resolveOneRemote(config, configDir, push.remoteUrl).state,
  }));
  // Identity-only, locally revoked, out-of-scope, and incomplete V5 states
  // still reach PreToolUse so GitHub mutations fail closed. No secret is read
  // from the V5 token artifact; only the state.json scoped token id is adapted.
  // An EXPIRED grant is NOT one of those states: it still identifies the
  // credential the pull-on-use refresh supersedes, and blocking it made that
  // refresh unreachable from inside a coding-agent session (#781).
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
    githubTargetReason:
      attribution?.targets.state === 'unattributed'
        ? attribution.targets.reason
        : missingExecutionCwd
          ? 'Codex did not supply the command execution directory'
          : undefined,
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
    durationMs:
      typeof payload.duration_ms === 'number' ? payload.duration_ms : undefined,
    toolUseId:
      typeof payload.tool_use_id === 'string' ? payload.tool_use_id : undefined,
    pluginConfig: config,
  };
}

function commandArgForTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  shell: ShellCommandRead,
): string[] {
  // apply_patch carries the patch text in `command`; PostToolUse reads it to
  // attribute the patch's edits. `readShellCommand` never treats it as a shell
  // command, so the push gate does not parse patch text.
  if (toolName === 'apply_patch') {
    return typeof toolInput.command === 'string' ? [toolInput.command] : [];
  }
  // Any other tool carrying a command line is a shell call, whatever the host
  // names it (#2073).
  return shell.kind === 'command' ? [shell.command] : [];
}
