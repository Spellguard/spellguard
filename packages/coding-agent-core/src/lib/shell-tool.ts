// SPDX-License-Identifier: Apache-2.0

/**
 * Which hook calls carry a shell command line, and where that command runs.
 *
 * Hosts name their shell tool differently. Claude Code and Codex say `Bash`,
 * Grok Build says `Shell`, Devin Desktop says `exec`. Grok Build and Devin
 * Desktop load Claude Code plugins but send their own names, so a check on the
 * name `Bash` skipped the push gate on those hosts: the gate failed open
 * (#2073).
 *
 * So a shell call is decided by the payload's shape, not by the tool's name. A
 * call whose `tool_input` carries a command line is a shell call whatever the
 * tool is called. The only exceptions are tools known to put something other
 * than a command line in `command`: Codex's `apply_patch` carries the patch
 * text there.
 */

/**
 * Names hosts are known or expected to give their shell tool. Each plugin's
 * PreToolUse matcher routes every one of these to the gate, and the tests hold
 * the manifests to this list. A call under one of these names whose command
 * cannot be read is blocked rather than waved through.
 */
export const SHELL_TOOL_NAMES = [
  'Bash',
  'bash',
  'Shell',
  'shell',
  'local_shell',
  'exec',
  'exec_command',
  'Execute',
  'execute_command',
  'run_command',
  'run_terminal_cmd',
  'run_terminal_command',
  'run_in_terminal',
  'run_shell_command',
  'PowerShell',
] as const;

const SHELL_TOOL_NAME_SET: ReadonlySet<string> = new Set(SHELL_TOOL_NAMES);

/** The block an agent sees when a known shell tool's command cannot be read. */
export const UNREADABLE_SHELL_COMMAND_MESSAGE =
  'Spellguard could not read the command this shell tool runs, so it cannot check the GitHub credential for it, and the call is blocked. The host sent the shell call in a shape Spellguard does not recognise. This is NOT a credential failure: nothing needs repairing or re-authorizing.';

/**
 * The longest shell command the gate reads, in characters. Every check it runs
 * is linear in the command, but its hook runs under a 5-second timeout after
 * which the host runs the command unchecked, on machines several times slower
 * than a laptop (#2185). Linux caps one argument at 128 KiB, so a host that
 * hands the command to `bash -c` there cannot run a longer one anyway.
 */
export const MAX_SHELL_COMMAND_LENGTH = 128 * 1024;

export const OVERLONG_SHELL_COMMAND_MESSAGE = `This shell command is longer than the ${MAX_SHELL_COMMAND_LENGTH.toLocaleString('en-US')} characters Spellguard reads, so it cannot check the GitHub credential for it, and the call is blocked. Write long content to a file with the file-editing tool, or split the command into shorter ones. This is NOT a credential failure: nothing needs repairing or re-authorizing.`;

/** Tools whose `tool_input.command` is not a shell command line. */
const NON_SHELL_COMMAND_TOOLS: ReadonlySet<string> = new Set(['apply_patch']);

/** Fields hosts carry a shell command line in, in the order they are read. */
const COMMAND_FIELDS = ['command', 'cmd', 'CommandLine', 'command_line'];

/** Fields hosts carry a shell call's working directory in. */
const EXECUTION_DIRECTORY_FIELDS = [
  'workdir',
  'cwd',
  'working_directory',
  'Cwd',
];

/**
 * What a PowerShell command may do that the push gate's parser, a POSIX shell
 * reader, cannot follow. `location`: it may move the shell (a location cmdlet
 * or alias starting a statement, `-C` or `--git-dir` with a Windows path,
 * code built at run time). `git-environment`: it may set git's environment
 * (`$env:GIT_…`, `[Environment]::…`), which can redirect even an explicit
 * target. `none` for any other command, and for every other shell. The text
 * is read loosely and across quotes; a name built from pieces still evades
 * it, and the git credential helper stays the authoritative check there.
 */
export type PowerShellRisk = 'none' | 'location' | 'git-environment';

const POWERSHELL_GIT_ENVIRONMENT =
  /env:\s*[\\/]?\{?\s*GIT_|\[(?:system\.)?environment\]/i;
const POWERSHELL_LOCATION =
  /(?:^|[;|&{(\n=,])\s*(?:cd|chdir|sl|set-location|pushd|push-location|popd|pop-location)(?![\w-])|\.SetLocation\b|\.InvokeScript\b|currentdirectory|\biex\b|invoke-expression|invoke-command|\bicm\b|\[scriptblock\]|(?:^|[\s;&|({])[&.]\s*[($'"]|\s-C\s+\S*\\|--git-dir|--work-tree/i;

export function powerShellRisk(
  toolName: string,
  args: string[],
): PowerShellRisk {
  if (!/powershell|pwsh/i.test(toolName)) return 'none';
  const text = args.join(' ');
  if (POWERSHELL_GIT_ENVIRONMENT.test(text)) return 'git-environment';
  return POWERSHELL_LOCATION.test(text) ? 'location' : 'none';
}

/**
 * False only for a tool known to carry something other than a shell command
 * line in `command`. Every other tool's command is read as a shell command.
 */
export function isShellCommandTool(toolName: string): boolean {
  return !NON_SHELL_COMMAND_TOOLS.has(toolName);
}

/** What a hook call says about the shell command it runs. */
export type ShellCommandRead =
  /** A shell call; `command` is its whole command line. */
  | { kind: 'command'; command: string }
  /** Not a shell call: the tool carries no command line. */
  | { kind: 'none' }
  /**
   * A known shell tool whose command Spellguard cannot read: the payload
   * carries none it recognises, or one longer than `MAX_SHELL_COMMAND_LENGTH`.
   * The gate cannot tell what it runs, so it must not wave it through;
   * `message` says why, for the block.
   */
  | { kind: 'unreadable'; message: string };

/**
 * Read the shell command line a hook call carries. An argv array is quoted
 * back into one command line, so a `["bash", "-lc", "<script>"]` call reaches
 * the same parser as its string form. A spawn-style `{command, args}` pair is
 * joined the same way. Two command fields that disagree leave it unknown which
 * one the host runs, so the call is unreadable.
 */
export function readShellCommand(
  toolName: string,
  toolInput: Record<string, unknown>,
): ShellCommandRead {
  if (!isShellCommandTool(toolName)) return { kind: 'none' };
  const commands = new Set<string>();
  for (const field of COMMAND_FIELDS) {
    const command = commandLineOf(toolInput[field], toolInput.args);
    if (command !== undefined) commands.add(command);
  }
  if (commands.size === 1) {
    const [command] = commands;
    return command.length > MAX_SHELL_COMMAND_LENGTH
      ? { kind: 'unreadable', message: OVERLONG_SHELL_COMMAND_MESSAGE }
      : { kind: 'command', command };
  }
  const unreadable = {
    kind: 'unreadable',
    message: UNREADABLE_SHELL_COMMAND_MESSAGE,
  } as const;
  if (commands.size > 1) return unreadable;
  return SHELL_TOOL_NAME_SET.has(toolName) ? unreadable : { kind: 'none' };
}

/** Where a hook call says its command runs. */
export type ShellExecutionDirectory =
  /** The payload names one directory. */
  | { kind: 'named'; path: string }
  /** The payload names none. */
  | { kind: 'unnamed' }
  /**
   * The payload names several that disagree, so which one the host uses is
   * unknown. Treated like an unnamed directory: never trusted.
   */
  | { kind: 'conflicting' };

/**
 * The directory a shell call says it runs in. Codex sends `workdir`; Grok
 * Build sends `working_directory`.
 */
export function shellExecutionDirectoryOf(
  toolInput: Record<string, unknown>,
): ShellExecutionDirectory {
  const named = new Set<string>();
  for (const field of EXECUTION_DIRECTORY_FIELDS) {
    const value = toolInput[field];
    if (typeof value === 'string' && value.length > 0) named.add(value);
  }
  if (named.size === 0) return { kind: 'unnamed' };
  if (named.size > 1) return { kind: 'conflicting' };
  const [path] = named;
  return { kind: 'named', path };
}

function commandLineOf(value: unknown, args: unknown): string | undefined {
  if (typeof value === 'string') {
    const rest = stringArray(args);
    return rest && rest.length > 0
      ? [value, ...rest.map(quoteShellWord)].join(' ')
      : value;
  }
  const argv = stringArray(value);
  return argv && argv.length > 0
    ? argv.map(quoteShellWord).join(' ')
    : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((w) => typeof w === 'string')
    ? (value as string[])
    : undefined;
}

/** POSIX single-quote a word unless it is plainly safe as-is. */
function quoteShellWord(word: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word)) return word;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}
