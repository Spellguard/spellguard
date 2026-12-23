// SPDX-License-Identifier: Apache-2.0

import type { RenderInput } from '@spellguard/coding-agent-core/lib/render-message';

/**
 * Build the `additionalContext` string a SessionStart hook should emit on
 * stdout so a user-actionable Spellguard status reaches the user.
 *
 * Why additionalContext (and not stderr / systemMessage / exit 2):
 * Claude Code has NO crisp visible SessionStart→user banner. Verified against
 * the real `claude` CLI + session transcript (2026-06-12):
 *   - clean-exit hook STDERR is captured into the transcript but NOT shown to
 *     the user;
 *   - a stdout `{systemMessage}` is IGNORED for SessionStart;
 *   - exit code 2 is WORST — Claude Code DROPS an exit-2 SessionStart hook's
 *     output entirely (no transcript attachment, stdout ignored), so neither
 *     the user nor the model sees it.
 * The ONLY channel that lands is `additionalContext`, which goes to the
 * MODEL's context. We therefore frame the actionable (error/warn) messages as
 * an explicit relay-to-the-user instruction so the model surfaces them on the
 * user's first turn. The complementary hard-stop is the git-credential helper,
 * which prints the same message to stderr exactly when git needs the token.
 *
 * Returns `null` for a purely informational run (healthy credential /
 * identity-only / "not configured" info) — nothing to relay.
 */
export function sessionStartAdditionalContext(
  messages: readonly RenderInput[],
): string | null {
  const actionable = messages.filter(
    (m) => m.level === 'error' || m.level === 'warn',
  );
  if (actionable.length === 0) return null;
  const lines = actionable.map((m) =>
    m.detail ? `${m.message} — ${m.detail}` : m.message,
  );
  return [
    'Spellguard session-start notice — relay the following to the user at the start of your reply (these are Spellguard credential states that need user action):',
    ...lines.map((l) => `• ${l}`),
  ].join('\n');
}
