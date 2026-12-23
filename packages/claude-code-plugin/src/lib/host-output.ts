// SPDX-License-Identifier: Apache-2.0

/**
 * PreToolUse answers in each host's own format.
 *
 * The decision is the plugin's (`runPreToolUse`); only its wording on stdout,
 * and the exit code, differ by host:
 *
 * - Claude Code reads `hookSpecificOutput.permissionDecision`, and drops a
 *   hook's stdout when it exits 2, so it always exits 0.
 * - Grok Build reads `decision` / `reason` in its terminal UI and
 *   `permission` / `updated_input` in its Agents Window, and also reads
 *   Claude Code's form for the Claude Code plugins it loads. Every form goes
 *   out at once, and a deny also exits 2, which Grok Build reads as a deny
 *   whatever it makes of stdout.
 * - Copilot reads `permissionDecision` / `permissionDecisionReason` and
 *   `modifiedArgs` at the top level.
 * - Oh My Pi runs no hook processes: the Spellguard extension
 *   (`omp/spellguard-extension.js`) runs this bin and returns `block` /
 *   `reason` / `input` from its `tool_call` handler as they come.
 */

import type { HookHostProfile } from './hook-host';

export interface PreToolUseAnswer {
  /** What to print on stdout, without the trailing newline. */
  readonly stdout: string;
  /** The exit code. */
  readonly exitCode: 0 | 2;
}

/** Answer that the call may go ahead unchanged. */
export function allowAnswer(): PreToolUseAnswer {
  return { stdout: '{}', exitCode: 0 };
}

/** Answer that the call is denied, with the reason shown to the agent. */
export function denyAnswer(
  host: HookHostProfile,
  reason: string,
): PreToolUseAnswer {
  const claude = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
  switch (host.output) {
    case 'claude':
      return { stdout: JSON.stringify(claude), exitCode: 0 };
    case 'grok':
      return {
        stdout: JSON.stringify({
          decision: 'deny',
          reason,
          permission: 'deny',
          user_message: reason,
          agent_message: reason,
          ...claude,
        }),
        exitCode: 2,
      };
    case 'copilot':
      return {
        stdout: JSON.stringify({
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        }),
        exitCode: 0,
      };
    case 'omp':
      return {
        stdout: JSON.stringify({ block: true, reason }),
        exitCode: 0,
      };
  }
}

/**
 * Answer that the call may go ahead with its tool input replaced. Never
 * approves the call: the host still asks the user whatever it would have
 * asked.
 *
 * `rawToolArgs` is the payload's own `toolArgs`: Copilot sends it as an object
 * or as JSON text, and the replacement goes back in the same form.
 */
export function rewriteAnswer(
  host: HookHostProfile,
  toolInput: Record<string, unknown>,
  rawToolArgs?: unknown,
): PreToolUseAnswer {
  switch (host.output) {
    case 'claude':
      return {
        stdout: JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            updatedInput: toolInput,
          },
        }),
        exitCode: 0,
      };
    case 'grok':
      return {
        stdout: JSON.stringify({
          updated_input: toolInput,
          updatedInput: toolInput,
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            updatedInput: toolInput,
          },
        }),
        exitCode: 0,
      };
    case 'copilot':
      return {
        stdout: JSON.stringify({
          modifiedArgs:
            typeof rawToolArgs === 'string'
              ? JSON.stringify(toolInput)
              : toolInput,
        }),
        exitCode: 0,
      };
    case 'omp':
      return { stdout: JSON.stringify({ input: toolInput }), exitCode: 0 };
  }
}
