// SPDX-License-Identifier: Apache-2.0

import { currentHookHost } from './hook-host';

/**
 * The framework this process reports as, by the server's name: Claude Code,
 * or the host this plugin acts for (`hook-host.ts`). Plugin-sync, the setup's
 * framework registration and the daemon's bootstrap frame all send it, so the
 * server records one framework for the agent.
 */
export function syncFramework(): string {
  return currentHookHost().framework;
}
