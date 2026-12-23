/** The environment variable that names the host. */
export declare const HOOK_HOST_ENV = "SPELLGUARD_HOOK_HOST";
/** The frameworks this plugin can act for, by the server's names. */
export type HookHostFramework = 'claude_code' | 'grok_build' | 'oh_my_pi' | 'copilot';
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
export declare const HOOK_HOSTS: Readonly<Record<HookHostFramework, HookHostProfile>>;
/**
 * The host this process acts for: the one `SPELLGUARD_HOOK_HOST` names, else
 * the one whose home holds this install, else Claude Code.
 */
export declare function currentHookHost(env?: Record<string, string | undefined>, pluginRoot?: string): HookHostProfile;
/**
 * The CLAUDE_ENV_FILE this process may write, or undefined. Only Claude Code
 * hands its sessions one, and only Claude Code's agent writes it: another
 * host started from inside a Claude Code session inherits the variable, and
 * writing that host's wiring there would hand the Claude Code session the
 * other agent's credential.
 */
export declare function hostEnvFile(env?: Record<string, string | undefined>, host?: HookHostProfile): string | undefined;
/**
 * Whether a tool call is the host's own shell tool, the one whose commands
 * the hooks time and whose commits they capture. Claude Code's are `Bash` and
 * `PowerShell`; another host's is any tool that carries a command line
 * (`Shell`, `bash`, `powershell`), since only that host's hooks run here.
 */
export declare function isHostShellTool(toolName: string, toolArgs: readonly string[], host?: HookHostProfile): boolean;
/**
 * Whether `framework` has a Spellguard agent of its own on this machine: its
 * config directory holds a config. A Claude Code install that another host
 * loads (Grok Build reads Claude Code's plugins) then stands down, since that
 * host's own install already gates and records its calls.
 */
export declare function hostHasOwnAgent(framework: string, rootDir?: string): boolean;
/** The profile for a framework this plugin can act for, or null. */
export declare function hookHostProfile(framework: string): HookHostProfile | null;
