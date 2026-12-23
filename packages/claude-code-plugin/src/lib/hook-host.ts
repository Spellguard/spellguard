// SPDX-License-Identifier: Apache-2.0

/**
 * Which coding agent this plugin acts for.
 *
 * This package is Claude Code's plugin, and it is also the shared plugin for
 * coding agents that have no Spellguard plugin of their own: Grok Build, Oh My
 * Pi and GitHub Copilot. Each of those hosts runs these bins with
 * `SPELLGUARD_HOOK_HOST` set to its canonical framework (through
 * `bin/hook-host`, which each host's manifest or hooks file names), so the
 * plugin reads and writes that framework's config directory, reports commits
 * and pushes under that framework, and answers in the format the host reads.
 *
 * Unset, the host is the one whose home holds this plugin's install (a copy
 * under `~/.grok/`, say, is Grok Build's), so a host that read the Claude Code
 * manifest of its own install still acts as itself. Otherwise it is Claude
 * Code, and a Claude Code session behaves exactly as before.
 */

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_CONTRACT } from '@spellguard/agent-control';
import { isClaudeCodeShellTool } from './claude-code-shell-tools';
import { FRAMEWORK_SLUG } from './framework-slug';

/** The environment variable that names the host. */
export const HOOK_HOST_ENV = 'SPELLGUARD_HOOK_HOST';

/** The frameworks this plugin can act for, by the server's names. */
export type HookHostFramework =
  | 'claude_code'
  | 'grok_build'
  | 'oh_my_pi'
  | 'copilot';

export interface HookHostProfile {
  /** Canonical framework, as the server and the plugin contract name it. */
  readonly framework: HookHostFramework;
  /** The `~/.config/spellguard/<pathSlug>/` directory segment. */
  readonly pathSlug: string;
  /** Product name shown to people. */
  readonly label: string;
  /**
   * How the host's shell commands get the Spellguard git helper: Claude Code
   * sources CLAUDE_ENV_FILE; the other hosts have no such file, so the
   * PreToolUse hook puts the same exports in front of each git or gh command
   * (`git-command-prefix.ts`).
   */
  readonly gitWiring: 'env_file' | 'command_prefix';
  /** The PreToolUse answer format the host reads (`host-output.ts`). */
  readonly output: 'claude' | 'grok' | 'copilot' | 'omp';
}

// The path slugs are written out, not read from the plugin contract at load:
// a hook that threw on a contract it could not read would stop every call of
// every host. A unit test holds them to the contract.
export const HOOK_HOSTS: Readonly<Record<HookHostFramework, HookHostProfile>> =
  {
    claude_code: {
      framework: 'claude_code',
      pathSlug: FRAMEWORK_SLUG,
      label: 'Claude Code',
      gitWiring: 'env_file',
      output: 'claude',
    },
    grok_build: {
      framework: 'grok_build',
      pathSlug: 'grok-build',
      label: 'Grok Build',
      gitWiring: 'command_prefix',
      output: 'grok',
    },
    oh_my_pi: {
      framework: 'oh_my_pi',
      pathSlug: 'oh-my-pi',
      label: 'Oh My Pi',
      gitWiring: 'command_prefix',
      output: 'omp',
    },
    copilot: {
      framework: 'copilot',
      pathSlug: 'copilot',
      label: 'GitHub Copilot',
      gitWiring: 'command_prefix',
      output: 'copilot',
    },
  };

function hookHostFrom(raw: string | undefined): HookHostFramework | null {
  if (!raw) return null;
  const slug = raw.trim().toLowerCase().replace(/-/g, '_');
  return Object.hasOwn(HOOK_HOSTS, slug) ? (slug as HookHostFramework) : null;
}

function homeRootOf(framework: HookHostFramework): string | undefined {
  return PLUGIN_CONTRACT.frameworks.find((f) => f.canonical === framework)
    ?.homeRoot;
}

/** This plugin's root: the bundle is `dist/bin/*.mjs`, the source `src/lib`. */
function defaultPluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

/** The host whose home directory (`.grok`, `.omp`, `.copilot`) holds `root`. */
function hostOfInstall(root: string): HookHostFramework | null {
  const segments = root.split(sep);
  for (const framework of Object.keys(HOOK_HOSTS) as HookHostFramework[]) {
    if (framework === 'claude_code') continue;
    const home = homeRootOf(framework);
    if (home && segments.includes(home)) return framework;
  }
  return null;
}

/**
 * The host this process acts for: the one `SPELLGUARD_HOOK_HOST` names, else
 * the one whose home holds this install, else Claude Code.
 */
export function currentHookHost(
  env: Record<string, string | undefined> = process.env,
  pluginRoot: string = defaultPluginRoot(),
): HookHostProfile {
  const host =
    hookHostFrom(env[HOOK_HOST_ENV]) ??
    hostOfInstall(pluginRoot) ??
    'claude_code';
  return HOOK_HOSTS[host];
}

/**
 * The CLAUDE_ENV_FILE this process may write, or undefined. Only Claude Code
 * hands its sessions one, and only Claude Code's agent writes it: another
 * host started from inside a Claude Code session inherits the variable, and
 * writing that host's wiring there would hand the Claude Code session the
 * other agent's credential.
 */
export function hostEnvFile(
  env: Record<string, string | undefined> = process.env,
  host: HookHostProfile = currentHookHost(env),
): string | undefined {
  if (host.gitWiring !== 'env_file') return undefined;
  return env.CLAUDE_ENV_FILE || undefined;
}

/**
 * Whether a tool call is the host's own shell tool, the one whose commands
 * the hooks time and whose commits they capture. Claude Code's are `Bash` and
 * `PowerShell`; another host's is any tool that carries a command line
 * (`Shell`, `bash`, `powershell`), since only that host's hooks run here.
 */
export function isHostShellTool(
  toolName: string,
  toolArgs: readonly string[],
  host: HookHostProfile = currentHookHost(),
): boolean {
  if (host.framework === 'claude_code') return isClaudeCodeShellTool(toolName);
  // The adapter puts a shell call's command line in `toolArgs` and leaves it
  // empty for every other call (`hook-payload-adapter.ts`).
  return toolArgs.length > 0;
}

/**
 * Whether `framework` has a Spellguard agent of its own on this machine: its
 * config directory holds a config. A Claude Code install that another host
 * loads (Grok Build reads Claude Code's plugins) then stands down, since that
 * host's own install already gates and records its calls.
 */
export function hostHasOwnAgent(
  framework: string,
  rootDir: string = spellguardRoot(),
): boolean {
  const profile = hookHostProfile(framework);
  if (!profile || profile.framework === 'claude_code') return false;
  return existsSync(join(rootDir, profile.pathSlug, 'config.json'));
}

/** `~/.config/spellguard`, exactly as config-store's `spellguardRootDir`. */
function spellguardRoot(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg
    ? join(xdg, 'spellguard')
    : join(homedir(), '.config', 'spellguard');
}

/** The profile for a framework this plugin can act for, or null. */
export function hookHostProfile(framework: string): HookHostProfile | null {
  const host = hookHostFrom(framework);
  return host ? HOOK_HOSTS[host] : null;
}
