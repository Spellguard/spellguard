// SPDX-License-Identifier: Apache-2.0

/**
 * Claude Code's part of the signed agent report (#2279,
 * internal design notes, "What the report states"): the
 * framework's binary, its configuration sources, and which settings state the
 * model and the permission mode. The shared code in `@spellguard/agent-control`
 * does the rest. Codex has its own copy of this file with the same exports.
 *
 * Only digests of these files leave the machine, never their content.
 */

import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type {
  ConfigurationSource,
  FrameworkReportProfile,
  SettingsPermissions,
} from '@spellguard/agent-control';
import { readPluginVersion } from './plugin-sync';

/** The largest file read. `~/.claude.json` keeps history and can grow. */
const MAX_BYTES = 32 * 1024 * 1024;

const MANAGED_DIRS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/Library/Application Support/ClaudeCode',
  linux: '/etc/claude-code',
  win32: 'C:\\ProgramData\\ClaudeCode',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A JSON file: parsed, `null` when absent, `'unreadable'` otherwise. */
export function readJsonSource(path: string | null): ConfigurationSource {
  if (!path) return null;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return 'unreadable';
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? null
      : 'unreadable';
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return 'unreadable';
  }
}

function userConfigDir(home: string, env: NodeJS.ProcessEnv): string {
  return env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR : join(home, '.claude');
}

function userStatePath(home: string, env: NodeJS.ProcessEnv): string {
  return env.CLAUDE_CONFIG_DIR
    ? join(env.CLAUDE_CONFIG_DIR, '.claude.json')
    : join(home, '.claude.json');
}

/**
 * The two MCP tables in `~/.claude.json`: its top-level `mcpServers` and the
 * checkout's project entry's. Nothing else in that file, which is mostly
 * state the framework writes.
 */
function userAndLocalMcp(
  state: ConfigurationSource,
  repoRoot: string | null,
): { user: ConfigurationSource; local: ConfigurationSource } {
  if (state === null) return { user: null, local: null };
  if (!isRecord(state)) return { user: 'unreadable', local: 'unreadable' };
  const user = isRecord(state.mcpServers) ? state.mcpServers : null;
  let local: ConfigurationSource = null;
  if (repoRoot && isRecord(state.projects)) {
    const entry = state.projects[resolve(repoRoot)];
    if (isRecord(entry) && isRecord(entry.mcpServers)) local = entry.mcpServers;
  }
  return { user, local };
}

/** The settings layers, highest precedence first. */
const SETTINGS_ORDER = [
  'managed_settings',
  'local_settings',
  'project_settings',
  'user_settings',
] as const;

function firstString(
  sources: Record<string, ConfigurationSource>,
  read: (settings: Record<string, unknown>) => unknown,
): string | null {
  for (const name of SETTINGS_ORDER) {
    const settings = sources[name];
    if (!isRecord(settings)) continue;
    const value = read(settings);
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

export const AGENT_REPORT_PROFILE: FrameworkReportProfile = {
  plugin: 'claude_code',
  framework: 'claude_code',
  binary: 'claude',
  readSources({ repoRoot, home, env }) {
    const managedDir = MANAGED_DIRS[process.platform] ?? null;
    const state = readJsonSource(userStatePath(home, env));
    const mcp = userAndLocalMcp(state, repoRoot);
    return {
      managed_settings: readJsonSource(
        managedDir ? join(managedDir, 'managed-settings.json') : null,
      ),
      managed_mcp: readJsonSource(
        managedDir ? join(managedDir, 'managed-mcp.json') : null,
      ),
      user_settings: readJsonSource(
        join(userConfigDir(home, env), 'settings.json'),
      ),
      project_settings: readJsonSource(
        repoRoot ? join(repoRoot, '.claude', 'settings.json') : null,
      ),
      local_settings: readJsonSource(
        repoRoot ? join(repoRoot, '.claude', 'settings.local.json') : null,
      ),
      project_mcp: readJsonSource(
        repoRoot ? join(repoRoot, '.mcp.json') : null,
      ),
      user_mcp: mcp.user,
      local_mcp: mcp.local,
    };
  },
  settingsModel(sources) {
    return firstString(sources, (settings) => settings.model);
  },
  settingsPermissions(sources): SettingsPermissions | null {
    const mode = firstString(sources, (settings) =>
      isRecord(settings.permissions) ? settings.permissions.defaultMode : null,
    );
    return mode === null
      ? null
      : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = env.ANTHROPIC_MODEL?.trim();
    return value ? value : null;
  },
  pluginVersion() {
    const version = readPluginVersion();
    return version === 'unknown' ? null : version;
  },
};
