import type { ReportingPlugin } from '@spellguard/coding-agent-core/lib/reporting-plugin';
import { type GithubPushTarget, type PushBlockReason, type PushSecretScanDeps, type ScannedPushCommits } from './push-secret-scan';
/** The 10-minute per-plugin dedupe file (mode 0600, max 200 entries). */
export declare const BLOCKED_DEDUPE_FILE = "push-blocked-sent.json";
export declare const BLOCKED_DEDUPE_WINDOW_MS: number;
/** 32 random bytes as 64 lowercase hex characters: a per-report salt. */
export declare function newReportSalt(): string;
/**
 * HMAC-SHA-256 of `"branch\n" + branch` keyed with the 32-byte salt.
 * Matches `saltedDigest(salt, 'branch', branch)` on Management so a customer
 * holding the branch name and the signed statement can verify the digest.
 */
export declare function saltedBranchDigest(salt: string, branch: string): string;
export interface LocalGitBranchContext {
    currentBranch: string | null;
    pushDefault: string;
    hasCustomPushRefspec: boolean;
    isMirrorRemote: boolean;
}
/**
 * The single destination branch a push targets, or null when the push does
 * not have exactly one destination branch the hook can name.
 */
export declare function destinationBranch(args: readonly string[], ctx: LocalGitBranchContext): string | null;
export interface BlockedPushResolved {
    headSha: string;
    commitShas: string[];
    commitsOutgoing: number | null;
    branch: string | null;
}
/**
 * Resolve the commits, head and local destination branch for one stopped
 * push. Returns null when no commit SHA can be resolved (no directory,
 * unborn branch, or not a git repository).
 */
export declare function resolveBlockedPush(target: GithubPushTarget, opts?: {
    env?: NodeJS.ProcessEnv;
    knownScan?: ScannedPushCommits;
    budgetMs?: number;
}): Promise<BlockedPushResolved | null>;
export interface BlockedPushReportItem {
    target: GithubPushTarget;
    reason: PushBlockReason;
    knownScan?: ScannedPushCommits;
}
/**
 * Build, dedupe and deliver blocked-push reports for every stopped push in
 * `items`. Best-effort: never throws and never alters the hook's block
 * decision.
 */
export declare function reportBlockedPushes(input: {
    items: readonly BlockedPushReportItem[];
    plugin: ReportingPlugin;
    deps: PushSecretScanDeps;
}): Promise<{
    sent: number;
    spooled: number;
    deduped: number;
    skipped: number;
}>;
