// SPDX-License-Identifier: Apache-2.0

import type { SecretCategoryId } from './categories';

/**
 * What a scan says about one commit (internal design notes,
 * sections 2 and 5). Nothing here holds matched text, line content, a line
 * number or a hash of a match: a finding is a rule id and a path.
 */

export const NOT_SCANNED_REASONS = [
  'size_limit',
  'time_limit',
  'shallow_boundary',
  'git_error',
] as const;

export type NotScannedReason = (typeof NOT_SCANNED_REASONS)[number];

export const COMMIT_SCAN_OUTCOMES = [
  'clean',
  'findings',
  'not_scanned',
] as const;

export type CommitScanOutcome = (typeof COMMIT_SCAN_OUTCOMES)[number];

export interface SecretScanFinding {
  readonly ruleId: SecretCategoryId;
  /** The file's path after the commit, as git names it. */
  readonly path: string;
}

export interface CommitScanCounts {
  /** File sections read that had a path after the commit. */
  readonly files: number;
  readonly addedLines: number;
  /** UTF-8 bytes of the added lines read, newlines included. */
  readonly addedBytes: number;
  /** Files skipped because their added content holds a NUL byte. */
  readonly binaryFilesSkipped: number;
}

export interface CommitScanResult {
  readonly commitSha: string;
  readonly outcome: CommitScanOutcome;
  /** Set only when `outcome` is `not_scanned`. */
  readonly reason?: NotScannedReason;
  /** Distinct rule and path pairs, first seen first, at most the limit. */
  readonly findings: readonly SecretScanFinding[];
  /** Distinct pairs past the limit. */
  readonly findingsTruncated: number;
  readonly counts: CommitScanCounts;
}

export interface ScanLimits {
  /** The newest commits listed for a push; older ones get no result. */
  readonly maxCommits: number;
  /**
   * Added text read per push before the rest is `size_limit`. One line of
   * git's output longer than this is `size_limit` too, whatever its kind,
   * so the scan never holds more than this much of one line in memory.
   */
  readonly maxAddedBytes: number;
  /** From the scan's start, for git and the scan together. */
  readonly timeMs: number;
  readonly maxFindingsPerCommit: number;
}

export const DEFAULT_SCAN_LIMITS: ScanLimits = Object.freeze({
  maxCommits: 1_000,
  maxAddedBytes: 32 * 1024 * 1024,
  timeMs: 6_000,
  maxFindingsPerCommit: 100,
});

export const EMPTY_COUNTS: CommitScanCounts = Object.freeze({
  files: 0,
  addedLines: 0,
  addedBytes: 0,
  binaryFilesSkipped: 0,
});

export function notScanned(
  commitSha: string,
  reason: NotScannedReason,
  counts: CommitScanCounts = EMPTY_COUNTS,
): CommitScanResult {
  return {
    commitSha,
    outcome: 'not_scanned',
    reason,
    findings: [],
    findingsTruncated: 0,
    counts,
  };
}
