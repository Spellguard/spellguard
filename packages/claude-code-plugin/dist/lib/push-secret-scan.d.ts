import type { ReportingPlugin } from '@spellguard/coding-agent-core/lib/reporting-plugin';
import { type CommitScanResult, type NotScannedReason, type ScanLimits } from '@spellguard/secret-scan';
import type { GithubCredentialState } from './github-grant-generation';
/** One `git push` in the command, where it runs and what it names. */
export interface GithubPushTarget {
    /** The directory git runs the push in; null when the command doesn't say. */
    cwd: string | null;
    /** The push's words after `push`. */
    args: string[];
    /** The URL of the remote it pushes to. */
    remoteUrl: string;
    /**
     * Set when the commits the push sends can't be listed before the command
     * runs: the command makes or changes commits before it pushes, or the
     * push's directory is unknown.
     */
    unscannable?: 'commits_change_first' | 'directory_unknown';
    /**
     * Per-target credential answer from the adapter (#2280): lets a multi-push
     * command report a credential stop only for the push whose own target
     * lacked a usable credential.
     */
    credentialState?: GithubCredentialState;
}
export interface PushSecretScanDeps {
    /** Management's origin, without `/v1`. */
    baseUrl: string;
    agentId: string;
    agentSecret: string;
    fetchImpl?: typeof fetch;
    /** Where the stored switch answers and the spool live. */
    configDir?: string;
    env?: NodeJS.ProcessEnv;
    limits?: Partial<ScanLimits>;
    now?: () => number;
}
/** How long the switch read may take. */
export declare const SWITCH_TIMEOUT_MS = 2000;
/** How long one report may take before it goes to the spool. */
export declare const REPORT_TIMEOUT_MS = 1500;
/** The most spooled reports one hook sends, and for how long. */
export declare const SPOOL_FLUSH_MAX = 50;
export declare const SPOOL_FLUSH_BUDGET_MS = 1000;
/** A spooled report older than this is dropped. */
export declare const SPOOL_MAX_AGE_MS: number;
export declare const SWITCH_FILE = "secret-scan-switch.json";
export declare const SPOOL_DIR = "secret-scan-outbox";
/** A repository a push goes to, as the switch and the report name it. */
interface PushRepository {
    host: string;
    /** Lowercase repository path (`owner/name`, or nested `group/sub/project`). */
    name: string;
}
/** Write a private file whole: an exclusive temp file, then a rename. */
export declare function writePrivateFile(path: string, content: string): void;
/**
 * Whether to scan each repository: Management's answer, else the answer
 * stored for it, else no. Every answer Management gives is stored.
 */
export declare function readSwitches(deps: PushSecretScanDeps, repos: PushRepository[]): Promise<Map<string, boolean>>;
/** The report body, as the route takes it. */
export interface SecretScanReportBody {
    kind: 'commit_secret_scan';
    host?: 'gitlab.com';
    repo_full_name: string;
    pattern_set: {
        id: string;
        version: number;
        digest: string;
    };
    push_blocked: boolean;
    commits: Array<{
        commit_sha: string;
        outcome: CommitScanResult['outcome'];
        reason?: NotScannedReason;
        findings?: Array<{
            rule_id: string;
            path: string;
        }>;
        findings_truncated?: number;
        counts: {
            files: number;
            added_lines: number;
            added_bytes: number;
            binary_files_skipped: number;
        };
        scanned_at: string;
    }>;
}
export declare function reportBody(input: {
    host?: string;
    repoFullName: string;
    pushBlocked: boolean;
    commits: readonly CommitScanResult[];
    scannedAt: Date;
}): SecretScanReportBody;
/** The access-or-content push stop reasons reported to Management (#2280). */
export type PushBlockReason = 'credential_absent' | 'credential_unavailable' | 'revoked_on_machine' | 'agent_not_recognized' | 'credential_revoked' | 'secret_scan_match';
/** The blocked-push report body, as POST /v1/observations/push-blocked takes it. */
export interface PushBlockedReportBody {
    kind: 'push_blocked';
    repo_full_name: string;
    reason: PushBlockReason;
    blocked_at: string;
    plugin: ReportingPlugin;
    salt: string;
    branch_digest: string | null;
    push: {
        head_sha: string;
        commit_shas: string[];
        commits_outgoing: number | null;
    };
}
/** Report kinds the shared outbox carries (#2277 + #2280). */
export type OutboxReportKind = 'commit_secret_scan' | 'push_blocked';
export type OutboxReportBody = SecretScanReportBody | PushBlockedReportBody;
/** What happened to one report: sent, kept to send again, or dropped. */
export type SendOutcome = 'sent' | 'retry' | 'drop';
/**
 * Send any outbox report now, or keep it in the shared spool (`secret-scan-outbox`)
 * for the next hook when Management is unreachable, busy or returns 5xx.
 */
export declare function deliverOutboxReport(deps: PushSecretScanDeps, body: OutboxReportBody): Promise<SendOutcome>;
/** Send a secret-scan report now, or keep it in the spool for the next hook. */
export declare function deliverReport(deps: PushSecretScanDeps, body: SecretScanReportBody): Promise<SendOutcome>;
/**
 * Send spooled reports (both secret-scan and blocked-push): at most
 * `SPOOL_FLUSH_MAX`, for at most `SPOOL_FLUSH_BUDGET_MS`. Legacy #2341 scan
 * entries with no `kind` field still read as `commit_secret_scan`. A report
 * older than seven days is dropped. A report from another agent or another
 * Management stays for its own plugin until it is that old.
 */
export declare function flushReportOutbox(deps: PushSecretScanDeps): Promise<{
    sent: number;
    kept: number;
    dropped: number;
}>;
/** Back-compat alias for the shared outbox flusher. */
export declare const flushSecretScanSpool: typeof flushReportOutbox;
/**
 * The block, per section 4 of the design: the rule, the path and the commit,
 * never the matched text or the line.
 */
export declare function blockMessage(commits: readonly CommitScanResult[]): string;
/** The block for a push whose commits can't be listed before it runs. */
export declare function unscannableMessage(why: NonNullable<GithubPushTarget['unscannable']>): string;
export type PushSecretScanVerdict = {
    decision: 'allow';
} | {
    decision: 'block';
    message: string;
};
/** One scanned push target's commits, exposed so blocked-push reports reuse them (#2280). */
export interface ScannedPushCommits {
    target: GithubPushTarget;
    /** Outgoing commit SHAs listed by the scanner, oldest first. */
    commitShas: string[];
    /** Whether older commits were omitted by `maxCommits`. */
    commitsOmitted: boolean;
    /** True when at least one commit in this push matched a secret pattern. */
    hasFindings: boolean;
}
export interface PushSecretScanRun {
    /** Whether the scan's results block the push. */
    verdict: PushSecretScanVerdict;
    /**
     * Each push target the scan actually listed commits for, so a blocked-push
     * report can reuse the commit list without running `git rev-list` twice.
     */
    scannedTargets: readonly ScannedPushCommits[];
    /**
     * Send the reports, given whether the push was blocked in the end. Sends
     * nothing when no repository was scanned.
     */
    report(pushBlocked: boolean): Promise<void>;
}
/**
 * Read the switch for each repository the command pushes to, and scan the
 * pushes whose repository answered on. A repository Spellguard can't name,
 * one that answered off, and a push that sends nothing get no scan and no
 * report. One time budget covers every push in the command.
 */
export declare function runPushSecretScan(targets: readonly GithubPushTarget[], deps: PushSecretScanDeps): Promise<PushSecretScanRun>;
export {};
