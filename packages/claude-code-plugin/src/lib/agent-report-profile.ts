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
import type { HookHostFramework } from './hook-host';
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

/** A plain UTF-8 text config file (e.g. Markdown/YAML instructions): string, `null` when absent, `'unreadable'` otherwise. */
export function readTextSource(path: string | null): ConfigurationSource {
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
    return readFileSync(path, 'utf8');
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

function firstStringIn(
  sources: Record<string, ConfigurationSource>,
  order: readonly string[],
  read: (settings: Record<string, unknown>) => unknown,
): string | null {
  for (const name of order) {
    const settings = sources[name];
    if (!isRecord(settings)) continue;
    const value = read(settings);
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function firstString(
  sources: Record<string, ConfigurationSource>,
  read: (settings: Record<string, unknown>) => unknown,
): string | null {
  return firstStringIn(sources, SETTINGS_ORDER, read);
}

function readSharedPluginVersion(): string | null {
  const version = readPluginVersion();
  return version === 'unknown' ? null : version;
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
  pluginVersion: readSharedPluginVersion,
};

const GROK_SETTINGS_ORDER = [
  'local_settings',
  'project_settings',
  'user_settings',
] as const;

const GROK_BUILD_REPORT_PROFILE: FrameworkReportProfile = {
  plugin: 'grok_build',
  framework: 'grok_build',
  binary: 'grok',
  readSources({ repoRoot, home, env }) {
    const userDir = env.GROK_CONFIG_DIR
      ? env.GROK_CONFIG_DIR
      : join(home, '.grok');
    return {
      user_settings: readJsonSource(join(userDir, 'settings.json')),
      user_mcp: readJsonSource(join(userDir, 'mcp.json')),
      project_settings: readJsonSource(
        repoRoot ? join(repoRoot, '.grok', 'settings.json') : null,
      ),
      local_settings: readJsonSource(
        repoRoot ? join(repoRoot, '.grok', 'settings.local.json') : null,
      ),
      project_mcp: readJsonSource(
        repoRoot ? join(repoRoot, '.mcp.json') : null,
      ),
      grok_mcp: readJsonSource(
        repoRoot ? join(repoRoot, '.grok', 'mcp.json') : null,
      ),
    };
  },
  settingsModel(sources) {
    return firstStringIn(
      sources,
      GROK_SETTINGS_ORDER,
      (settings) => settings.model,
    );
  },
  settingsPermissions(sources): SettingsPermissions | null {
    const mode = firstStringIn(sources, GROK_SETTINGS_ORDER, (settings) =>
      isRecord(settings.permissions)
        ? (settings.permissions.defaultMode ?? settings.permissions.mode)
        : settings.permissionMode,
    );
    return mode === null
      ? null
      : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = env.GROK_MODEL?.trim();
    return value ? value : null;
  },
  pluginVersion: readSharedPluginVersion,
};

const OMP_SETTINGS_ORDER = [
  'project_settings',
  'project_config',
  'user_settings',
  'user_config',
] as const;

const OH_MY_PI_REPORT_PROFILE: FrameworkReportProfile = {
  plugin: 'oh_my_pi',
  framework: 'oh_my_pi',
  binary: 'omp',
  readSources({ repoRoot, home, env }) {
    const userDir = env.PI_CODING_AGENT_DIR
      ? env.PI_CODING_AGENT_DIR
      : join(home, '.omp', 'agent');
    return {
      user_config: readJsonSource(join(userDir, 'config.json')),
      user_settings: readJsonSource(join(userDir, 'settings.json')),
      user_mcp: readJsonSource(join(userDir, 'mcp.json')),
      project_config: readJsonSource(
        repoRoot ? join(repoRoot, '.omp', 'config.json') : null,
      ),
      project_settings: readJsonSource(
        repoRoot ? join(repoRoot, '.omp', 'settings.json') : null,
      ),
      project_mcp: readJsonSource(
        repoRoot ? join(repoRoot, '.omp', 'mcp.json') : null,
      ),
    };
  },
  settingsModel(sources) {
    return firstStringIn(
      sources,
      OMP_SETTINGS_ORDER,
      (settings) => settings.model ?? settings.defaultModel,
    );
  },
  settingsPermissions(sources): SettingsPermissions | null {
    const mode = firstStringIn(sources, OMP_SETTINGS_ORDER, (settings) =>
      isRecord(settings.permissions)
        ? (settings.permissions.mode ?? settings.permissions.defaultMode)
        : settings.permissionMode,
    );
    return mode === null
      ? null
      : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = (env.PI_MODEL ?? env.OMP_MODEL)?.trim();
    return value ? value : null;
  },
  pluginVersion: readSharedPluginVersion,
};

const COPILOT_SETTINGS_ORDER = ['user_config'] as const;

const COPILOT_REPORT_PROFILE: FrameworkReportProfile = {
  plugin: 'copilot',
  framework: 'copilot',
  binary: 'copilot',
  readSources({ repoRoot, home, env }) {
    const userDir = env.COPILOT_CONFIG_DIR
      ? env.COPILOT_CONFIG_DIR
      : join(home, '.copilot');
    return {
      user_config: readJsonSource(join(userDir, 'config.json')),
      user_mcp: readJsonSource(join(userDir, 'mcp-config.json')),
      project_mcp: readJsonSource(
        repoRoot ? join(repoRoot, '.vscode', 'mcp.json') : null,
      ),
      repo_instructions: readTextSource(
        repoRoot ? join(repoRoot, '.github', 'copilot-instructions.md') : null,
      ),
      repo_setup_steps: readTextSource(
        repoRoot ? join(repoRoot, '.github', 'copilot-setup-steps.yml') : null,
      ),
    };
  },
  settingsModel(sources) {
    return firstStringIn(
      sources,
      COPILOT_SETTINGS_ORDER,
      (settings) => settings.model,
    );
  },
  settingsPermissions(sources): SettingsPermissions | null {
    const mode = firstStringIn(sources, COPILOT_SETTINGS_ORDER, (settings) =>
      isRecord(settings.permissions)
        ? (settings.permissions.mode ?? settings.permissions.defaultMode)
        : settings.permissionMode,
    );
    return mode === null
      ? null
      : { mode, approval_policy: null, sandbox_mode: null };
  },
  environmentModel(env) {
    const value = env.COPILOT_MODEL?.trim();
    return value ? value : null;
  },
  pluginVersion: readSharedPluginVersion,
};

const HOST_REPORT_PROFILES: Readonly<
  Record<HookHostFramework, FrameworkReportProfile>
> = {
  claude_code: AGENT_REPORT_PROFILE,
  grok_build: GROK_BUILD_REPORT_PROFILE,
  oh_my_pi: OH_MY_PI_REPORT_PROFILE,
  copilot: COPILOT_REPORT_PROFILE,
};

/** The signed agent-report profile for one host this shared plugin acts for. */
export function agentReportProfileForHost(
  host: HookHostFramework,
): FrameworkReportProfile {
  return HOST_REPORT_PROFILES[host];
}
