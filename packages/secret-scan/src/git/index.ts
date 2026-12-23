// SPDX-License-Identifier: Apache-2.0

/**
 * The Node-only half of `@spellguard/secret-scan`: find a push's outgoing
 * commits, read their added lines from git, apply the limits and return one
 * result per commit (internal design notes, section 2).
 */

import {
  type CommitScanResult,
  DEFAULT_SCAN_LIMITS,
  type ScanLimits,
} from '../results';
import { listOutgoingCommits } from './outgoing';
import type { GitFailure } from './run-git';
import { scanCommits } from './scan-commits';

export {
  COMMIT_FORMAT,
  COMMIT_MARKER,
  DiffParseError,
  type DiffHandlers,
  DiffParser,
  postImagePath,
  unquoteC,
} from './diff-parser';
export {
  listOutgoingCommits,
  type OutgoingCommits,
  type OutgoingInput,
} from './outgoing';
export {
  type PushArgs,
  type PushSource,
  type RefspecSource,
  parsePushArgs,
  refspecSource,
} from './push-args';
export { type GitFailure, scannerGitArgs, scannerGitEnv } from './run-git';
export { LOG_ARGS, type ScanCommitsInput, scanCommits } from './scan-commits';

export interface ScanPushInput {
  /** The directory the push runs in. */
  cwd: string;
  /** The push's words after `push`. */
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
  limits?: Partial<ScanLimits>;
}

export type PushScan =
  | {
      kind: 'scanned';
      /** One per outgoing commit listed, oldest first. */
      commits: CommitScanResult[];
      /** Whether older outgoing commits were left out by `maxCommits`. */
      commitsOmitted: boolean;
    }
  /** The push sends no commit: no scan and no report. */
  | { kind: 'nothing'; why: 'delete' | 'dry_run' | 'no_sources' }
  /** git failed or ran out of time before the commits were known. */
  | { kind: 'not_listed'; failure: GitFailure };

/**
 * Scans the commits a `git push` with these arguments would send, within the
 * limits. A commit a limit cut off is `not_scanned` with that reason, never
 * clean.
 */
export async function scanPush(input: ScanPushInput): Promise<PushScan> {
  const limits: ScanLimits = { ...DEFAULT_SCAN_LIMITS, ...input.limits };
  const deadline = Date.now() + limits.timeMs;
  const outgoing = await listOutgoingCommits({
    cwd: input.cwd,
    args: input.args,
    env: input.env,
    deadline,
    maxCommits: limits.maxCommits,
  });
  if (outgoing.kind === 'nothing') return outgoing;
  if (outgoing.kind === 'error') {
    return { kind: 'not_listed', failure: outgoing.failure };
  }
  const commits = await scanCommits({
    cwd: input.cwd,
    shas: outgoing.shas,
    env: input.env,
    deadline,
    limits,
    shallowBoundary: outgoing.shallowBoundary,
  });
  return { kind: 'scanned', commits, commitsOmitted: outgoing.omitted };
}
