// SPDX-License-Identifier: Apache-2.0

// MCP Guard as a library, with nothing Node-only in it: the guard (guard.ts)
// and an upstream over any MCP transport. It runs where the `mcp-guard`
// command can't, inside a Cloudflare Worker for one. The package root also
// exports the command's stdio guard (McpGuardProxy).

export {
  CORRELATION_ID_META_KEY,
  DELEGATION_TOKEN_META_KEY,
  McpGuard,
  type McpGuardOptions,
} from './guard';
export type { Upstream } from './types';
export { TransportUpstream } from './upstream/transport';
