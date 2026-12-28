/**
 * The signed agent report (#2279, internal design notes, "The
 * signed text"): one line of JSON the plugin builds for each commit report and
 * signs with its report key. Management checks the signature, compares the
 * text's commit facts with the report's body, and puts the exact text and the
 * signature in the commit statement, so a customer can check them offline.
 *
 * The server parses this text in `workers/services/agent-report/report-text.ts`.
 * The two are pinned together by `tests/unit/agent-report/agent-report.test.ts`.
 */
/** The report text's own kind and format. */
export declare const AGENT_REPORT_KIND = "agent-commit-report";
export declare const AGENT_REPORT_FORMAT = 1;
/**
 * Bytes signed before the text. The prefix keeps a report signature from being
 * taken for a key proof, or the reverse.
 */
export declare const AGENT_REPORT_SIGNING_PREFIX = "spellguard agent commit report v1\n";
/** Bytes signed before the public key in a registration's proof. */
export declare const REPORT_KEY_PROOF_PREFIX = "spellguard report key v1\n";
/** A model the plugin can name. Anything else goes out as `unrecognized`. */
export declare const AGENT_REPORT_MODEL_PATTERN: RegExp;
/** A permission value the plugin can name. */
export declare const AGENT_REPORT_PERMISSION_PATTERN: RegExp;
/** A framework or plugin version. */
export declare const AGENT_REPORT_VERSION_PATTERN: RegExp;
/** A configuration source's role name. */
export declare const AGENT_REPORT_SOURCE_PATTERN: RegExp;
export declare const UNRECOGNIZED = "unrecognized";
/** Where a stated value came from. */
export type AgentReportValueSource = 'hook' | 'environment' | 'settings';
/** The coding-agent plugins that sign commit reports. */
export declare const AGENT_REPORT_PLUGINS: readonly ["claude_code", "codex", "grok_build", "oh_my_pi", "copilot"];
export type AgentReportPlugin = (typeof AGENT_REPORT_PLUGINS)[number];
export declare function isAgentReportPlugin(value: unknown): value is AgentReportPlugin;
export type AgentReportArrival = 'made' | 'replayed' | 'pulled' | 'unknown';
export interface AgentReportModel {
    value: string;
    source: AgentReportValueSource;
}
export interface AgentReportPermissions {
    /** Claude Code's permission mode, or the mode Codex's hook states. */
    mode: string | null;
    /** Codex's `approval_policy`. */
    approval_policy: string | null;
    /** Codex's `sandbox_mode`. */
    sandbox_mode: string | null;
    source: AgentReportValueSource;
}
export interface AgentReportConfiguration {
    format: number;
    digest: string;
    sources: Record<string, string | null>;
}
/** Everything the signed text states. */
export interface AgentReportInput {
    /** The agent's UUID, lowercase. */
    agentId: string;
    plugin: AgentReportPlugin;
    /** The report key's fingerprint, or null when the plugin has no key. */
    keyFingerprint: string | null;
    /** Omitting the host preserves existing GitHub.com report bytes. */
    repositoryHost?: 'github.com' | 'gitlab.com';
    repoFullName: string;
    /** The commit SHA, any case: stated lowercase. */
    commitSha: string;
    /** As the report body states it, or null when it sends none. */
    arrival: AgentReportArrival | null;
    /** The body's attribution counts, or null when it has none. */
    attribution: {
        agentAttributedLines: number;
        totalChangedLines: number;
        files: number;
    } | null;
    frameworkVersion: string | null;
    pluginVersion: string | null;
    model: AgentReportModel | null;
    permissions: AgentReportPermissions | null;
    configuration: AgentReportConfiguration;
}
/**
 * The exact text the plugin signs: `JSON.stringify` over a fixed object, its
 * members in this order. No time and no nonce, so the same report gives the
 * same bytes and a repeat writes no second statement.
 *
 * Only values a statement may hold in the clear (D3): no branch, session id,
 * path, message or diff.
 */
export declare function agentReportText(input: AgentReportInput): string;
/** The bytes a report signature covers. */
export declare function agentReportSigningBytes(text: string): Buffer;
/** The bytes a registration's proof of possession covers. */
export declare function reportKeyProofBytes(publicKeyB64url: string): Buffer;
/** The request body's `agent_report` member. */
export interface AgentReportBody {
    text: string;
    /** base64url Ed25519 signature, or absent when the plugin has no key. */
    signature?: string;
}
