/**
 * PostToolUse hook — emits `commit` observations after `git commit` Bash calls.
 *
 * Claude Code's runtime calls this hook after each tool execution returns.
 * We filter for `git commit` commands, shell out to `git rev-parse HEAD` to
 * capture the SHA that was just created, and emit a scope-filtered observation
 * via the observation pipeline.
 *
 * In addition to git observation emission, every PostToolUse event is also
 * forwarded to `recordEditFromToolUse`, which persists `Edit` and `Write`
 * tool calls into a local SQLite edit store. The store is opened/closed per
 * call; WAL mode in edit-store.ts keeps that cheap and concurrency-safe.
 *
 * This is the symmetric counterpart of the PreToolUse hook: PreToolUse blocks
 * revoked credentials before a push; PostToolUse records what the agent just
 * committed so the control plane has a full audit trail.
 *
 * Commit-attribution emit (added 2026-05-20): in addition to the lightweight
 * `/v1/observations` POST, this hook also drives `emitCommitObservation` for
 * `git commit` Bash calls. The richer payload (file/line attribution via the
 * edit-store + git-show diff) writes through to the `commits` +
 * `commit_plugin_observations` tables — without this call the broker only
 * ever sees the lightweight observation event, `commits.plugin_observed`
 * stays false, and downstream attribution joins (commit_agent_attribution,
 * commit_deviations) are unreachable. The credential daemon ALSO drives
 * this via the fs-watch commit-watcher; both paths are idempotent (server
 * `ON CONFLICT DO UPDATE`), and the daemon path catches commits made
 * outside an active Claude Code session.
 */
import type { HookStatedValues } from '@spellguard/agent-control';
import { ObservationQueue } from '@spellguard/coding-agent-core/lib/observation-emitter';
import { type ObserveResult } from '@spellguard/coding-agent-core/lib/observation-pipeline';
export interface PostToolUseInput {
    toolName: string;
    toolArgs: string[];
    cwd: string;
    remoteUrl?: string;
    agentId: string;
    scopedTokenId: string;
    /** False when config is identity-only, locally revoked, or V5 is unusable. */
    localCredentialAvailable?: boolean;
    clientSessionId: string;
    endpoint: string;
    agentSecret: string;
    queue?: ObservationQueue;
    /** Test seam: override the child_process.execSync call. */
    execImpl?: (cmd: string, opts?: {
        cwd?: string;
    }) => string;
    /**
     * Structured tool input from Claude Code's PostToolUse event. Used to
     * persist Edit/Write tool calls into the local edit store. Optional so
     * pre-existing callers (e.g. test fixtures that only exercise the git
     * commit path) keep working without modification.
     */
    toolInput?: Record<string, unknown>;
    /** PostToolUse's tool result; a Write's previous content comes from it. */
    toolResponse?: unknown;
    /**
     * Override the rootDir under which the edit store is opened. Defaults to
     * `~/.spellguard`. Test-injectable so unit tests can use a temp dir and
     * avoid polluting the developer's real `~/.spellguard/edits.db`.
     */
    editsRootDir?: string;
    /**
     * The environment the session was started with, for `SPELLGUARD_TASK_ID`
     * (#2275). Defaults to this hook process's own, which it inherits from the
     * framework process. Test-injectable.
     */
    env?: Record<string, string | undefined>;
    /**
     * PostToolUse `duration_ms` for the Bash command, when Claude Code provides
     * it. FALLBACK source for the Bash-edit capture's command window — the primary
     * source is the PreToolUse-stamped command start (see `toolUseId`). `duration_ms`
     * is documented OPTIONAL, so the capture never depends on it alone.
     */
    durationMs?: number;
    /**
     * The tool-use id (shared by PreToolUse and PostToolUse for the same call).
     * Used to look up the PreToolUse-stamped command start time so the capture's
     * mtime window covers the command's real runtime. Falls back to the session
     * id when absent.
     */
    toolUseId?: string;
    /**
     * What the hook input stated for the session: the model and the permission
     * mode (#2279). The agent report records them as `hook` values.
     */
    hookStated?: HookStatedValues;
    /**
     * The plugin's config directory, where the report key lives (#2279). The
     * hook's entry point passes it; without it the report is sent unsigned and
     * without an agent report.
     */
    reportConfigDir?: string;
}
export type PostToolUseDecision = {
    decision: 'allow';
    observation?: ObserveResult | null;
} | {
    decision: 'skip';
}
/**
 * Another host (Grok Build, Devin Desktop) ran a commit through this
 * plugin's hooks. It is not captured; `message` tells the user why (#2088).
 */
 | {
    decision: 'unsupported_host';
    message: string;
};
/**
 * Runtime PostToolUse entrypoint registered in `plugin.json`. Emits a `commit`
 * observation after a `git commit` Bash call completes successfully.
 */
export declare function runPostToolUse(hookInput: PostToolUseInput): Promise<PostToolUseDecision>;
export default runPostToolUse;
