import { type CanonicalOptions, type ConfigurationSource } from './canonical';
import { type HookStatedValues } from './hook-stated';
import { type ReportKeyState } from './report-key';
import { type AgentReportArrival, type AgentReportBody, type AgentReportPlugin } from './signed-report';
/** The settings a framework states for the model and permissions. */
export interface SettingsPermissions {
    mode: string | null;
    approval_policy: string | null;
    sandbox_mode: string | null;
}
/** What a plugin tells the shared code about its framework. */
export interface FrameworkReportProfile {
    plugin: AgentReportPlugin;
    /** The framework's name in the configuration digest. */
    framework: string;
    /** The framework's command, for `--version`. */
    binary: string;
    /**
     * Every configuration source role the framework defines, each parsed, or
     * `null` when absent, or `'unreadable'`. `repoRoot` is null outside a
     * checkout.
     */
    readSources(input: {
        repoRoot: string | null;
        home: string;
        env: NodeJS.ProcessEnv;
    }): Record<string, ConfigurationSource>;
    canonicalOptions?: Record<string, CanonicalOptions>;
    /** The model the parsed sources state, by the framework's precedence. */
    settingsModel(sources: Record<string, ConfigurationSource>): string | null;
    /** The permissions the parsed sources state. */
    settingsPermissions(sources: Record<string, ConfigurationSource>): SettingsPermissions | null;
    /** The model the environment states, if the framework reads one. */
    environmentModel(env: NodeJS.ProcessEnv): string | null;
    /** The plugin's own version, from its manifest. */
    pluginVersion(): string | null;
}
/** The commit facts the report repeats from its body. */
export interface AgentReportCommit {
    /** Omitting the host preserves existing GitHub.com report bytes. */
    repositoryHost?: 'github.com' | 'gitlab.com';
    repoFullName: string;
    commitSha: string;
    arrival: AgentReportArrival | null;
    attribution: {
        agentAttributedLines: number;
        totalChangedLines: number;
        files: number;
    } | null;
}
/**
 * The `agent_report` member for one commit report: the text, and its
 * signature when the plugin has a key. Reads the configuration, never sends
 * it; only digests go in the text.
 */
export declare function buildAgentReport(input: {
    profile: FrameworkReportProfile;
    configDir: string;
    agentId: string;
    sessionId: string | null;
    commit: AgentReportCommit;
    /** The checkout's top level, or null when unknown. */
    repoRoot: string | null;
    /** What this hook's own input states, if it is a hook. */
    hookStated?: HookStatedValues;
    env?: NodeJS.ProcessEnv;
    home?: string;
}): Promise<AgentReportBody>;
/** What registering the key came to. */
export type ReportKeyOutcome = {
    ok: true;
    fingerprint: string;
    state: ReportKeyState;
} | {
    ok: false;
    reason: string;
    status?: number;
};
/**
 * Make the report key if there is none and register it with Management. A
 * registration already answered for this key and this Management origin is
 * not sent again unless `force` is set; the session start forces it, so a key
 * a person retired is noticed at the next session. A key Management says is
 * retired is deleted and a new one made and registered, once.
 *
 * Never throws: a key that can't be made or registered leaves the plugin
 * sending unsigned reports, as before this change.
 */
export declare function ensureReportKey(input: {
    configDir: string;
    agentId: string;
    agentSecret: string;
    baseUrl: string;
    plugin: AgentReportPlugin;
    force?: boolean;
    fetchImpl?: typeof fetch;
    now?: () => Date;
}): Promise<ReportKeyOutcome>;
/**
 * The session start's part (#2279): record what the SessionStart input states
 * for the session (the model, the permission mode), ask the framework for its
 * version once so commits don't wait on it, and register the report key,
 * forced, so a key a person retired is replaced at the next session. Bounded
 * by `timeoutMs` (default 8 s) and never throws: a session never waits on the
 * report key or fails because of it.
 */
export declare function startAgentReportSession(input: {
    /** The SessionStart hook's stdin, as received. */
    hookInput: string;
    configDir: string;
    plugin: AgentReportPlugin;
    binary: string;
    identity: {
        agentId: string;
        agentSecret: string;
        baseUrl: string;
    } | null;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
}): Promise<ReportKeyOutcome | null>;
