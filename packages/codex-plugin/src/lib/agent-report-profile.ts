// SPDX-License-Identifier: Apache-2.0

/**
 * Codex's part of the signed agent report (#2279,
 * internal design notes, "What the report states"): the
 * framework's binary, its configuration sources, and which settings state the
 * model and the permissions. The shared code in `@spellguard/agent-control`
 * does the rest. Claude Code has its own copy of this file with the same
 * exports.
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
import { parse } from 'smol-toml';
import { readPluginVersion } from './plugin-sync';

const MAX_BYTES = 4 * 1024 * 1024;

/** Codex's managed configuration, where an administrator pins settings. */
const MANAGED_CONFIG_PATHS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/etc/codex/managed_config.toml',
  linux: '/etc/codex/managed_config.toml',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A TOML file: parsed, `null` when absent, `'unreadable'` otherwise. */
export function readTomlSource(path: string | null): ConfigurationSource {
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
    return parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return 'unreadable';
  }
}

/**
 * The user's `config.toml` with its `projects` table cut to this checkout's
 * entry: the table lists every directory Codex ever trusted, which is about
 * the machine, not the agent's configuration.
 */
function userConfigForRepo(
  config: ConfigurationSource,
  repoRoot: string | null,
): ConfigurationSource {
  if (!isRecord(config) || !isRecord(config.projects)) return config;
  const { projects: _projects, ...rest } = config;
  const entry = repoRoot ? config.projects[resolve(repoRoot)] : undefined;
  if (entry === undefined) return rest;
  return { ...rest, projects: { [resolve(repoRoot as string)]: entry } };
}

/** The layers, highest precedence first. */
const LAYER_ORDER = [
  'managed_config',
  'project_config',
  'user_config',
] as const;

/** A key's value in one layer, with the layer's selected profile first. */
function layerValue(
  layer: Record<string, unknown>,
  profileName: string | null,
  key: string,
): unknown {
  if (profileName && isRecord(layer.profiles)) {
    const profile = layer.profiles[profileName];
    if (isRecord(profile) && profile[key] !== undefined) return profile[key];
  }
  return layer[key];
}

function selectedProfile(
  sources: Record<string, ConfigurationSource>,
): string | null {
  for (const name of LAYER_ORDER) {
    const layer = sources[name];
    if (isRecord(layer) && typeof layer.profile === 'string') {
      return layer.profile;
    }
  }
  return null;
}

function firstString(
  sources: Record<string, ConfigurationSource>,
  key: string,
): string | null {
  const profileName = selectedProfile(sources);
  for (const name of LAYER_ORDER) {
    const layer = sources[name];
    if (!isRecord(layer)) continue;
    const value = layerValue(layer, profileName, key);
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function codexHome(home: string, env: NodeJS.ProcessEnv): string {
  return env.CODEX_HOME ? env.CODEX_HOME : join(home, '.codex');
}

export const AGENT_REPORT_PROFILE: FrameworkReportProfile = {
  plugin: 'codex',
  framework: 'codex',
  binary: 'codex',
  readSources({ repoRoot, home, env }) {
    return {
      managed_config: readTomlSource(
        MANAGED_CONFIG_PATHS[process.platform] ?? null,
      ),
      user_config: userConfigForRepo(
        readTomlSource(join(codexHome(home, env), 'config.toml')),
        repoRoot,
      ),
      project_config: readTomlSource(
        repoRoot ? join(repoRoot, '.codex', 'config.toml') : null,
      ),
    };
  },
  // Codex writes its own notices into config.toml as the user dismisses them.
  canonicalOptions: {
    user_config: { dropTopLevelKeys: ['notice'] },
    project_config: { dropTopLevelKeys: ['notice'] },
    managed_config: { dropTopLevelKeys: ['notice'] },
  },
  settingsModel(sources) {
    return firstString(sources, 'model');
  },
  settingsPermissions(sources): SettingsPermissions | null {
    const approval = firstString(sources, 'approval_policy');
    const sandbox = firstString(sources, 'sandbox_mode');
    if (approval === null && sandbox === null) return null;
    return { mode: null, approval_policy: approval, sandbox_mode: sandbox };
  },
  environmentModel() {
    return null;
  },
  pluginVersion() {
    const version = readPluginVersion();
    return version === 'unknown' ? null : version;
  },
};
