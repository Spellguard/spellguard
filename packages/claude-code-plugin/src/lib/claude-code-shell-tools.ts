// SPDX-License-Identifier: Apache-2.0

/**
 * Claude Code's own shell tools, whose payload `cwd` is where they run: `Bash`,
 * and `PowerShell` (on by default on Windows, opt-in elsewhere through
 * CLAUDE_CODE_USE_POWERSHELL_TOOL). The push gate's adapter, the PreToolUse
 * command timing and the PostToolUse commit capture all read this one list.
 */
const CLAUDE_CODE_SHELL_TOOLS: ReadonlySet<string> = new Set([
  'Bash',
  'PowerShell',
]);

/** Whether a tool is one of Claude Code's own shell tools. */
export function isClaudeCodeShellTool(toolName: string): boolean {
  return CLAUDE_CODE_SHELL_TOOLS.has(toolName);
}
