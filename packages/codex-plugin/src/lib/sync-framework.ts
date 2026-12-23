// SPDX-License-Identifier: Apache-2.0

/**
 * The framework this process reports as, by the server's name. The Codex
 * plugin acts only for Codex; the Claude Code plugin's copy answers for the
 * hosts it acts for too.
 */
export function syncFramework(): string {
  return 'codex';
}
