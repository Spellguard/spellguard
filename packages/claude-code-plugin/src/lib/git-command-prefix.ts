// SPDX-License-Identifier: Apache-2.0

/**
 * Git wiring for hosts without an env file.
 *
 * Claude Code sources CLAUDE_ENV_FILE into every shell command, so session
 * start writes the git credential-helper exports there once. Grok Build, Oh My
 * Pi and Copilot have no such file and no hook that sets the environment of
 * later commands, but each lets a PreToolUse hook replace the command it is
 * about to run. So for a command that runs git or gh, the hook puts the same
 * exports (`gitConfigEnvLines`, the one builder both wirings use) in front of
 * it: inherited credential helpers cleared, the Spellguard helper registered
 * for the granted hosts only, gh pinned to the agent's scoped token.
 *
 * A command that runs neither is left as it is.
 */

import { readShellCommand } from '@spellguard/coding-agent-core/lib/shell-tool';
import type { SpellguardConfig } from './config-store';
import { ensureStableHelper, gitConfigEnvLines } from './env-file-writer';
import { ghConfigDirPath } from './gh-config-dir';
import { wiringExtraHosts } from './github-grant-generation';

/** `git` or `gh` as a word: a command that may reach a forge. */
const RUNS_GIT_OR_GH = /(^|[^A-Za-z0-9_.-])(git|gh)([^A-Za-z0-9_-]|$)/;

/** How every prefixed command starts, so a command is never prefixed twice. */
const PREFIX_MARK = 'export GIT_CONFIG_COUNT=';

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * The credential helper git runs for this framework: the helper, told which
 * framework's tokens to read (`bin/spellguard-git-helper`). Git runs a `!`
 * helper through the shell with the action appended, so the variable is set
 * for that one run only and never stays in the agent's shell, where another
 * agent started from it would inherit it.
 */
export function frameworkHelper(helperPath: string, pathSlug: string): string {
  return `!SPELLGUARD_FW_SLUG=${shellQuote(pathSlug)} ${shellQuote(helperPath)}`;
}

/** Whether the command line may run git or gh. */
export function runsGitOrGh(command: string): boolean {
  return RUNS_GIT_OR_GH.test(command);
}

/**
 * The command to run in place of `command`: the git wiring exports, then the
 * command itself on its own line, so a multi-line or compound command keeps
 * its meaning. Null when the command runs neither git nor gh.
 */
export function prefixGitCommand(args: {
  command: string;
  config: SpellguardConfig;
  configDir: string;
  /** The host's config directory segment, which the git helper reads. */
  pathSlug: string;
}): string | null {
  if (!runsGitOrGh(args.command)) return null;
  if (args.command.startsWith(PREFIX_MARK)) return null;
  const lines = gitConfigEnvLines({
    helperPath: frameworkHelper(
      ensureStableHelper(args.configDir),
      args.pathSlug,
    ),
    gitAuthorName: args.config.gitAuthorName,
    gitAuthorEmail: args.config.gitAuthorEmail,
    ghConfigDir: ghConfigDirPath(args.configDir, args.config.agentId),
    extraHosts: wiringExtraHosts(args.configDir),
  });
  return `${lines.join('\n')}\n${args.command}`;
}

/**
 * The tool input to run in place of `toolInput`, with its command prefixed,
 * or null when nothing changes. Every other field is kept, so the host runs
 * the same call with only the command rewritten.
 */
export function rewriteShellToolInput(args: {
  toolName: string;
  toolInput: Record<string, unknown>;
  config: SpellguardConfig;
  configDir: string;
  pathSlug: string;
}): Record<string, unknown> | null {
  const shell = readShellCommand(args.toolName, args.toolInput);
  if (shell.kind !== 'command') return null;
  const field = Object.hasOwn(args.toolInput, 'command')
    ? 'command'
    : Object.hasOwn(args.toolInput, 'cmd')
      ? 'cmd'
      : null;
  if (field === null || typeof args.toolInput[field] !== 'string') return null;
  const prefixed = prefixGitCommand({
    command: args.toolInput[field] as string,
    config: args.config,
    configDir: args.configDir,
    pathSlug: args.pathSlug,
  });
  return prefixed === null ? null : { ...args.toolInput, [field]: prefixed };
}
