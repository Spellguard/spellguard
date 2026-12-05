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
export declare const SHELL_TOOL_NAMES: readonly ["Bash", "bash", "Shell", "shell", "local_shell", "exec", "exec_command", "Execute", "execute_command", "run_command", "run_terminal_cmd", "run_terminal_command", "run_in_terminal", "run_shell_command", "PowerShell"];
/** The block an agent sees when a known shell tool's command cannot be read. */
export declare const UNREADABLE_SHELL_COMMAND_MESSAGE = "Spellguard could not read the command this shell tool runs, so it cannot check the GitHub credential for it, and the call is blocked. The host sent the shell call in a shape Spellguard does not recognise. This is NOT a credential failure: nothing needs repairing or re-authorizing.";
/**
 * The longest shell command the gate reads, in characters. Every check it runs
 * is linear in the command, but its hook runs under a 5-second timeout after
 * which the host runs the command unchecked, on machines several times slower
 * than a laptop (#2185). Linux caps one argument at 128 KiB, so a host that
 * hands the command to `bash -c` there cannot run a longer one anyway.
 */
export declare const MAX_SHELL_COMMAND_LENGTH: number;
export declare const OVERLONG_SHELL_COMMAND_MESSAGE: string;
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
export declare function powerShellRisk(toolName: string, args: string[]): PowerShellRisk;
/**
 * False only for a tool known to carry something other than a shell command
 * line in `command`. Every other tool's command is read as a shell command.
 */
export declare function isShellCommandTool(toolName: string): boolean;
/** What a hook call says about the shell command it runs. */
export type ShellCommandRead = 
/** A shell call; `command` is its whole command line. */
{
    kind: 'command';
    command: string;
}
/** Not a shell call: the tool carries no command line. */
 | {
    kind: 'none';
}
/**
 * A known shell tool whose command Spellguard cannot read: the payload
 * carries none it recognises, or one longer than `MAX_SHELL_COMMAND_LENGTH`.
 * The gate cannot tell what it runs, so it must not wave it through;
 * `message` says why, for the block.
 */
 | {
    kind: 'unreadable';
    message: string;
};
/**
 * Read the shell command line a hook call carries. An argv array is quoted
 * back into one command line, so a `["bash", "-lc", "<script>"]` call reaches
 * the same parser as its string form. A spawn-style `{command, args}` pair is
 * joined the same way. Two command fields that disagree leave it unknown which
 * one the host runs, so the call is unreadable.
 */
export declare function readShellCommand(toolName: string, toolInput: Record<string, unknown>): ShellCommandRead;
/** Where a hook call says its command runs. */
export type ShellExecutionDirectory = 
/** The payload names one directory. */
{
    kind: 'named';
    path: string;
}
/** The payload names none. */
 | {
    kind: 'unnamed';
}
/**
 * The payload names several that disagree, so which one the host uses is
 * unknown. Treated like an unnamed directory: never trusted.
 */
 | {
    kind: 'conflicting';
};
/**
 * The directory a shell call says it runs in. Codex sends `workdir`; Grok
 * Build sends `working_directory`.
 */
export declare function shellExecutionDirectoryOf(toolInput: Record<string, unknown>): ShellExecutionDirectory;
