// SPDX-License-Identifier: Apache-2.0

/**
 * The MCP servers Claude Code is configured to start (#2219), read at session
 * start for plugin-sync. Claude Code reads them from:
 *
 *  - `~/.claude.json` `mcpServers` (user scope) and
 *    `projects[<cwd>].mcpServers` (local scope: this user, this project),
 *    under `$CLAUDE_CONFIG_DIR` when that is set;
 *  - `<cwd>/.mcp.json` `mcpServers` (project scope, checked in);
 *  - the admin-managed `managed-mcp.json` (managed scope).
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

/** `~/.claude.json` carries per-project history and can grow; cap the read. */
const MAX_CONFIG_BYTES = 32 * 1024 * 1024;

const MANAGED_MCP_PATHS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/Library/Application Support/ClaudeCode/managed-mcp.json',
  linux: '/etc/claude-code/managed-mcp.json',
  win32: 'C:\\ProgramData\\ClaudeCode\\managed-mcp.json',
};

export interface CollectMcpServersOptions {
  /** The project directory (default: the hook's working directory). */
  cwd?: string;
  /** Override the user config file (default: `~/.claude.json`). */
  userConfigPath?: string;
  /** Override the managed file (default: the platform's managed path). */
  managedConfigPath?: string | null;
}

function readJson(path: string): unknown {
  try {
    if (statSync(path).size > MAX_CONFIG_BYTES) return undefined;
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function serversIn(table: unknown, scope: McpServerScope): McpServerSummary[] {
  if (!isRecord(table)) return [];
  return Object.entries(table)
    .map(([name, entry]) => summarizeMcpServer(name, scope, entry))
    .filter((server): server is McpServerSummary => server !== null);
}

function defaultUserConfigPath(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir ? join(dir, '.claude.json') : join(homedir(), '.claude.json');
}

export function collectMcpServers(
  options: CollectMcpServersOptions = {},
): McpServerSummary[] | undefined {
  try {
    const cwd = resolve(options.cwd ?? process.cwd());
    const user = readJson(options.userConfigPath ?? defaultUserConfigPath());
    const projects = isRecord(user) ? user.projects : undefined;
    const local = isRecord(projects) ? projects[cwd] : undefined;
    const project = readJson(join(cwd, '.mcp.json'));
    const managedPath =
      options.managedConfigPath === undefined
        ? MANAGED_MCP_PATHS[process.platform]
        : options.managedConfigPath;
    const managed = managedPath ? readJson(managedPath) : undefined;
    return boundMcpServers([
      ...serversIn(
        isRecord(managed) ? managed.mcpServers : undefined,
        'managed',
      ),
      ...serversIn(isRecord(local) ? local.mcpServers : undefined, 'local'),
      ...serversIn(
        isRecord(project) ? project.mcpServers : undefined,
        'project',
      ),
      ...serversIn(isRecord(user) ? user.mcpServers : undefined, 'user'),
    ]);
  } catch {
    return undefined;
  }
}
