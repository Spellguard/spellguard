// SPDX-License-Identifier: Apache-2.0

/**
 * The MCP servers Codex is configured to start (#2219), read at session start
 * for plugin-sync. Codex reads them from the `[mcp_servers.<name>]` tables of:
 *
 *  - `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`): user scope;
 *  - `<cwd>/.codex/config.toml`, a trusted project's own config: project scope.
 *
 * Every entry goes through `summarizeMcpServer`, so only names leave the box.
 * Never throws: an unreadable file contributes nothing, and a failure of the
 * whole read returns `undefined`, which leaves the last report in place.
 */
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type McpServerScope,
  type McpServerSummary,
  boundMcpServers,
  summarizeMcpServer,
} from '@spellguard/coding-agent-core/lib/mcp-server-summary';
import { parse } from 'smol-toml';

const MAX_CONFIG_BYTES = 4 * 1024 * 1024;

export interface CollectMcpServersOptions {
  /** The project directory (default: the hook's working directory). */
  cwd?: string;
  /** Override `~/.codex` / CODEX_HOME (tests). */
  codexHome?: string;
}

function readToml(path: string): unknown {
  try {
    if (statSync(path).size > MAX_CONFIG_BYTES) return undefined;
    return parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function serversIn(config: unknown, scope: McpServerScope): McpServerSummary[] {
  const table = isRecord(config) ? config.mcp_servers : undefined;
  if (!isRecord(table)) return [];
  return Object.entries(table)
    .map(([name, entry]) => summarizeMcpServer(name, scope, entry))
    .filter((server): server is McpServerSummary => server !== null);
}

export function collectMcpServers(
  options: CollectMcpServersOptions = {},
): McpServerSummary[] | undefined {
  try {
    const home =
      options.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
    const cwd = resolve(options.cwd ?? process.cwd());
    const projectPath = join(cwd, '.codex', 'config.toml');
    const userPath = join(home, 'config.toml');
    return boundMcpServers([
      // A project whose `.codex` IS the Codex home is not a second scope.
      ...(resolve(projectPath) === resolve(userPath)
        ? []
        : serversIn(readToml(projectPath), 'project')),
      ...serversIn(readToml(userPath), 'user'),
    ]);
  } catch {
    return undefined;
  }
}
