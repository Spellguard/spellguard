import { type CommandGithubPush } from '@spellguard/coding-agent-core/lib/github-command-target';
import { type SpellguardConfig, readConfig } from './config-store';
import { type GithubCredentialState } from './github-grant-generation';
export interface ClaudeCodeHookPayload {
    session_id?: string;
    cwd?: string;
    tool_name?: string;
    tool_input?: Record<string, unknown>;
    duration_ms?: number;
    tool_use_id?: string;
    tool_response?: unknown;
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
    githubPushes?: Array<CommandGithubPush & {
        credentialState?: GithubCredentialState;
    }>;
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
    execImpl?: (cmd: string, opts: {
        cwd: string;
        encoding: 'utf8';
    }) => string;
    /** Test seam: override the framework credential directory. */
    configDir?: string;
}
/**
 * Returns the adapted input, or `null` if the plugin is unconfigured (no
 * `~/.config/spellguard/config.json` yet) or its config can't be read.
 * Caller treats `null` as "skip silently" — the plugin can't usefully
 * observe anything without credentials.
 */
export declare function adaptHookPayload(payload: ClaudeCodeHookPayload, opts?: AdaptHookPayloadOptions): AdaptedHookInput | null;
