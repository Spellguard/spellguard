// SPDX-License-Identifier: Apache-2.0

import type { SecretCategory, SecretCategoryId } from '../categories';
import { PUSH_SCAN_CATEGORIES } from '../categories';
import {
  type CommitScanResult,
  type NotScannedReason,
  type ScanLimits,
  type SecretScanFinding,
  notScanned,
} from '../results';
import { scanLine } from '../scan-line';
import {
  COMMIT_FORMAT,
  type DiffHandlers,
  DiffParseError,
  DiffParser,
} from './diff-parser';
import { type GitFailure, streamGitLines } from './run-git';

/**
 * Reads each commit's own added lines from git and scans them
 * (internal design notes, section 2). One `git log` reads every
 * commit, in the order given, each against its parents: an ordinary commit's
 * added lines, a merge's lines new against every parent, a root commit's
 * every line.
 *
 * Results never hold what matched: a finding is a rule id and a path.
 */

/** The `git log` options that fix what the scanner reads. */
export const LOG_ARGS = [
  'log',
  '--no-walk=unsorted',
  '--stdin',
  `--format=${COMMIT_FORMAT}`,
  '--root',
  '--cc',
  '-U0',
  '--inter-hunk-context=0',
  '-M',
  '--text',
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--no-relative',
  '--submodule=short',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--no-notes',
  '--no-show-signature',
] as const;

export interface ScanCommitsInput {
  cwd: string;
  /** Commits to scan, oldest first. */
  shas: readonly string[];
  env?: NodeJS.ProcessEnv;
  /** Epoch milliseconds after which git is stopped. */
  deadline: number;
  limits: Pick<ScanLimits, 'maxAddedBytes' | 'maxFindingsPerCommit'>;
  /** Commits whose parents a shallow clone cut off. */
  shallowBoundary?: ReadonlySet<string>;
  categories?: readonly SecretCategory[];
}

interface FileState {
  path: string | null;
  binary: boolean;
  rules: Set<SecretCategoryId>;
}

interface CommitState {
  sha: string;
  files: number;
  addedLines: number;
  addedBytes: number;
  binaryFilesSkipped: number;
  /** Distinct rule and path pairs, keyed `rule\0path`, first seen first. */
  findings: Map<string, SecretScanFinding>;
  file: FileState | null;
}

/** One result per input SHA, in input order. */
export async function scanCommits(
  input: ScanCommitsInput,
): Promise<CommitScanResult[]> {
  const categories = input.categories ?? PUSH_SCAN_CATEGORIES;
  const shallow = input.shallowBoundary ?? new Set<string>();
  const results = new Map<string, CommitScanResult>();
  const toRead: string[] = [];
  const seenToRead = new Set<string>();
  for (const sha of input.shas) {
    if (shallow.has(sha)) results.set(sha, notScanned(sha, 'shallow_boundary'));
    else if (!seenToRead.has(sha)) {
      seenToRead.add(sha);
      toRead.push(sha);
    }
  }
  if (toRead.length === 0) return inInputOrder(input.shas, results);
  const expected = new Set(toRead);

  // Held in an object: the handlers below change it while git runs.
  const state: {
    current: CommitState | null;
    addedBytesTotal: number;
    unexpected: boolean;
    sizeExceeded: boolean;
  } = {
    current: null,
    addedBytesTotal: 0,
    unexpected: false,
    sizeExceeded: false,
  };

  const closeFile = (commit: CommitState) => {
    const file = commit.file;
    commit.file = null;
    if (!file || file.path === null) return;
    if (file.binary) {
      commit.binaryFilesSkipped++;
      return;
    }
    for (const ruleId of file.rules) {
      const key = `${ruleId}\u0000${file.path}`;
      if (!commit.findings.has(key)) {
        commit.findings.set(key, { ruleId, path: file.path });
      }
    }
  };

  const finish = (commit: CommitState) => {
    closeFile(commit);
    const all = [...commit.findings.values()];
    const kept = all.slice(0, input.limits.maxFindingsPerCommit);
    results.set(commit.sha, {
      commitSha: commit.sha,
      // A finding past the limit still makes the commit a match.
      outcome: all.length > 0 ? 'findings' : 'clean',
      findings: kept,
      findingsTruncated: all.length - kept.length,
      counts: {
        files: commit.files,
        addedLines: commit.addedLines,
        addedBytes: commit.addedBytes,
        binaryFilesSkipped: commit.binaryFilesSkipped,
      },
    });
  };

  const handlers: DiffHandlers = {
    commit(sha) {
      if (state.current) finish(state.current);
      if (!expected.has(sha) || results.has(sha)) {
        state.unexpected = true;
        state.current = null;
        return;
      }
      state.current = {
        sha,
        files: 0,
        addedLines: 0,
        addedBytes: 0,
        binaryFilesSkipped: 0,
        findings: new Map(),
        file: null,
      };
    },
    file(path) {
      const current = state.current;
      if (!current) return;
      closeFile(current);
      current.file = { path, binary: false, rules: new Set() };
      if (path !== null) current.files++;
    },
    added(text) {
      const current = state.current;
      if (!current) return;
      const bytes = Buffer.byteLength(text) + 1;
      current.addedLines++;
      current.addedBytes += bytes;
      state.addedBytesTotal += bytes;
      if (state.addedBytesTotal > input.limits.maxAddedBytes) {
        state.sizeExceeded = true;
        return;
      }
      const file = current.file;
      if (!file || file.path === null || file.binary) return;
      if (text.includes('\u0000')) {
        file.binary = true;
        file.rules.clear();
        return;
      }
      for (const ruleId of scanLine(text, categories)) file.rules.add(ruleId);
    },
  };
  const parser = new DiffParser(handlers);

  const outcome = await streamGitLines(
    LOG_ARGS,
    {
      cwd: input.cwd,
      env: input.env,
      deadline: input.deadline,
      input: `${toRead.join('\n')}\n`,
      maxLineBytes: input.limits.maxAddedBytes,
    },
    (line): GitFailure | undefined => {
      try {
        parser.line(line);
      } catch (error) {
        if (error instanceof DiffParseError) return 'git_error';
        throw error;
      }
      if (state.unexpected) return 'git_error';
      if (state.sizeExceeded) return 'size_limit';
      return undefined;
    },
  );

  if (outcome.ok && state.current && !parser.inHunk) {
    finish(state.current);
    state.current = null;
  }
  // The commit being read when git stopped, and every one after it, get the
  // reason git stopped. A commit is finished only once the next one starts,
  // or git exits cleanly after it. A commit git never printed is an error.
  // If git stopped for size_limit or time_limit mid-commit after a non-binary
  // file already matched, preserve the confirmed findings rather than
  // downgrading to not_scanned (which allows the push).
  const reason: NotScannedReason = outcome.ok ? 'git_error' : outcome.failure;
  const inProgress = state.current;
  if (
    inProgress &&
    (reason === 'size_limit' || reason === 'time_limit') &&
    (inProgress.findings.size > 0 ||
      (inProgress.file !== null &&
        inProgress.file.path !== null &&
        !inProgress.file.binary &&
        inProgress.file.rules.size > 0))
  ) {
    finish(inProgress);
  }
  for (const sha of toRead) {
    if (results.has(sha)) continue;
    const counts = inProgress?.sha === sha ? countsOf(inProgress) : undefined;
    results.set(sha, notScanned(sha, reason, counts));
  }
  return inInputOrder(input.shas, results);
}

function inInputOrder(
  shas: readonly string[],
  results: ReadonlyMap<string, CommitScanResult>,
): CommitScanResult[] {
  return shas.map((sha) => results.get(sha) ?? notScanned(sha, 'git_error'));
}

function countsOf(commit: CommitState) {
  return {
    files: commit.files,
    addedLines: commit.addedLines,
    addedBytes: commit.addedBytes,
    binaryFilesSkipped: commit.binaryFilesSkipped,
  };
}
