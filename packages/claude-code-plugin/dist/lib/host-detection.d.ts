export type HookHost = {
    kind: 'claude_code';
}
/**
 * Another host; `framework` and `label` name it when known (`grok_build`,
 * "Grok Build").
 */
 | {
    kind: 'foreign';
    framework?: string;
    label?: string;
};
/**
 * The host a session start comes from, when one other than Claude Code runs
 * this plugin: Claude Code always hands its session start a CLAUDE_ENV_FILE,
 * and the environment names the host. Null for Claude Code itself.
 */
export declare function sessionStartForeignHost(env?: Record<string, string | undefined>): string | null;
/**
 * The foreign host named by the tool name itself (`SHELL_TOOL_HOSTS`), or
 * null. Used by the Claude Code install's stand-down check so a real Claude
 * Code session running an MCP or custom shell tool with inherited editor
 * variables (`CURSOR_VERSION`, `GROK_*`) never skips the push gate or commit
 * capture just because that host also has an agent on the machine.
 */
export declare function foreignToolHost(toolName: string, toolInput: Record<string, unknown>): string | null;
/**
 * Classify the host from one hook call. A call that carries no shell command
 * (Edit, Write, Read) cannot tell hosts apart and counts as Claude Code.
 */
export declare function detectHookHost(toolName: string, toolInput: Record<string, unknown>, env?: Record<string, string | undefined>): HookHost;
/**
 * What the user is told when another host runs a commit through this plugin.
 * It claims only what holds: Spellguard has no integration for the host, so
 * its commits are not tracked reliably (this hook does not capture them, but a
 * Spellguard daemon watching the same repository may), while the push gate
 * still applies.
 */
export declare function unsupportedHostMessage(host: HookHost): string;
