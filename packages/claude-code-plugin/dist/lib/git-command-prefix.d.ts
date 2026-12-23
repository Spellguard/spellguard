import type { SpellguardConfig } from './config-store';
/**
 * The credential helper git runs for this framework: the helper, told which
 * framework's tokens to read (`bin/spellguard-git-helper`). Git runs a `!`
 * helper through the shell with the action appended, so the variable is set
 * for that one run only and never stays in the agent's shell, where another
 * agent started from it would inherit it.
 */
export declare function frameworkHelper(helperPath: string, pathSlug: string): string;
/** Whether the command line may run git or gh. */
export declare function runsGitOrGh(command: string): boolean;
/**
 * The command to run in place of `command`: the git wiring exports, then the
 * command itself on its own line, so a multi-line or compound command keeps
 * its meaning. Null when the command runs neither git nor gh.
 */
export declare function prefixGitCommand(args: {
    command: string;
    config: SpellguardConfig;
    configDir: string;
    /** The host's config directory segment, which the git helper reads. */
    pathSlug: string;
}): string | null;
/**
 * The tool input to run in place of `toolInput`, with its command prefixed,
 * or null when nothing changes. Every other field is kept, so the host runs
 * the same call with only the command rewritten.
 */
export declare function rewriteShellToolInput(args: {
    toolName: string;
    toolInput: Record<string, unknown>;
    config: SpellguardConfig;
    configDir: string;
    pathSlug: string;
}): Record<string, unknown> | null;
