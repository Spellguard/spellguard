// SPDX-License-Identifier: Apache-2.0

/**
 * Which host is running this plugin's hooks.
 *
 * Grok Build and Devin Desktop load Claude Code plugins and run their hooks.
 * Their pushes go through the same push gate, but a commit made there is not
 * captured as this claude_code agent's commit, and the user is told why
 * (#2088): Devin Desktop has no Spellguard integration yet, and Grok Build has
 * its own (`spellguard setup grok-build`), which this plugin runs as Grok
 * Build's agent (`hook-host.ts`).
 *
 * The payload decides. Claude Code's shell tools are `Bash` and, on Windows
 * (or with CLAUDE_CODE_USE_POWERSHELL_TOOL), `PowerShell`; a shell call under
 * any other name comes from another host. The environment only names which
 * host it is: a variable such as `CURSOR_VERSION` can be inherited by a real
 * Claude Code session started from that editor's terminal, so it never turns
 * a Claude Code call into a foreign one.
 */

import { PLUGIN_CONTRACT } from '@spellguard/agent-control';
import { readShellCommand } from '@spellguard/coding-agent-core/lib/shell-tool';
import { isClaudeCodeShellTool } from './claude-code-shell-tools';
import { hookHostProfile } from './hook-host';

export type HookHost =
  | { kind: 'claude_code' }
  /**
   * Another host; `framework` and `label` name it when known (`grok_build`,
   * "Grok Build").
   */
  | { kind: 'foreign'; framework?: string; label?: string };

/** Tool names one host is known to use for its shell tool. */
const SHELL_TOOL_HOSTS: Record<string, string> = {
  Shell: 'grok_build',
  exec: 'devin',
};

/** Environment variable prefixes that name a host, checked in order. */
const ENVIRONMENT_HOSTS: ReadonlyArray<[RegExp, string]> = [
  [/^GROK_/, 'grok_build'],
  [/^CURSOR_VERSION$/, 'grok_build'],
  [/^DEVIN_/, 'devin'],
];

/**
 * Credentials a user sets for a provider's API (GROK_API_KEY for xAI, say)
 * say nothing about which host is running, so they never name one.
 */
const CREDENTIAL_NAME = /(_API_KEY|_KEY|_TOKEN|_SECRET)$/;

function hostLabel(canonical: string | undefined): string | undefined {
  if (!canonical) return undefined;
  return (
    hookHostProfile(canonical)?.label ??
    PLUGIN_CONTRACT.reservedFrameworks.find((r) => r.canonical === canonical)
      ?.label
  );
}

function hostFromEnvironment(
  env: Record<string, string | undefined>,
): string | undefined {
  const names = Object.keys(env).filter(
    (name) => env[name] !== undefined && !CREDENTIAL_NAME.test(name),
  );
  for (const [pattern, host] of ENVIRONMENT_HOSTS) {
    if (names.some((name) => pattern.test(name))) return host;
  }
  return undefined;
}

/**
 * The host a session start comes from, when one other than Claude Code runs
 * this plugin: Claude Code always hands its session start a CLAUDE_ENV_FILE,
 * and the environment names the host. Null for Claude Code itself.
 */
export function sessionStartForeignHost(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env.CLAUDE_ENV_FILE) return null;
  return hostFromEnvironment(env) ?? null;
}

/**
 * The foreign host named by the tool name itself (`SHELL_TOOL_HOSTS`), or
 * null. Used by the Claude Code install's stand-down check so a real Claude
 * Code session running an MCP or custom shell tool with inherited editor
 * variables (`CURSOR_VERSION`, `GROK_*`) never skips the push gate or commit
 * capture just because that host also has an agent on the machine.
 */
export function foreignToolHost(
  toolName: string,
  toolInput: Record<string, unknown>,
): string | null {
  if (isClaudeCodeShellTool(toolName)) return null;
  if (readShellCommand(toolName, toolInput).kind === 'none') return null;
  return SHELL_TOOL_HOSTS[toolName] ?? null;
}

/**
 * Classify the host from one hook call. A call that carries no shell command
 * (Edit, Write, Read) cannot tell hosts apart and counts as Claude Code.
 */
export function detectHookHost(
  toolName: string,
  toolInput: Record<string, unknown>,
  env: Record<string, string | undefined> = process.env,
): HookHost {
  if (isClaudeCodeShellTool(toolName)) return { kind: 'claude_code' };
  if (readShellCommand(toolName, toolInput).kind === 'none') {
    return { kind: 'claude_code' };
  }
  const host = SHELL_TOOL_HOSTS[toolName] ?? hostFromEnvironment(env);
  return { kind: 'foreign', framework: host, label: hostLabel(host) };
}

/**
 * What the user is told when another host runs a commit through this plugin.
 * It claims only what holds: Spellguard has no integration for the host, so
 * its commits are not tracked reliably (this hook does not capture them, but a
 * Spellguard daemon watching the same repository may), while the push gate
 * still applies.
 */
export function unsupportedHostMessage(host: HookHost): string {
  const name = host.kind === 'foreign' && host.label ? host.label : 'This host';
  const own =
    host.kind === 'foreign' && host.framework
      ? hookHostProfile(host.framework)
      : null;
  if (own) {
    return `Spellguard: ${name} is running the Claude Code plugin, so commits made here are not tracked reliably. Connect ${name} itself with \`spellguard setup ${own.pathSlug}\`. Pushes are still checked against your Spellguard credential.`;
  }
  return `Spellguard: ${name} is not a supported framework yet, so commits made here are not tracked reliably. Pushes are still checked against your Spellguard credential.`;
}
