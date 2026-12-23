// SPDX-License-Identifier: Apache-2.0

// How a commit reached this machine, read from git's HEAD reflog (#2283).
//
// A commit report says whether this machine made the commit or only received
// it. The server counts a report against the unregistered-agent rule only
// when the machine made the commit: a registered agent's machine that pulls
// someone else's commit reports it too, and that report must not clear the
// commit.
//
// Git appends one line to `.git/logs/HEAD` for every move of HEAD:
//
//   <old-sha> <new-sha> <name> <<email>> <unix-time> <tz>\t<action>: <text>
//
// The action names the command (`commit`, `commit (amend)`, `cherry-pick`,
// `pull --rebase origin main (pick)`, `checkout`, ...). The ident is the
// person git ran as. A commit this machine made has that ident as its
// committer, so a `made` or `replayed` action whose commit has another
// committer is `unknown`.
//
// - `made`: this machine wrote the commit (commit, a merge it made).
// - `replayed`: this machine wrote a new commit that copies one (cherry-pick,
//   revert, am, a rebase pick, an amend of a commit authored by someone else).
//   The content can be another author's.
// - `pulled`: the commit arrived (fast-forward pull or merge, checkout, reset,
//   clone, the upstream tip a rebase starts from).
// - `unknown`: anything else, a missing reflog included.

import { closeSync, openSync, readSync, statSync } from 'node:fs';

export type CommitArrival = 'made' | 'replayed' | 'pulled' | 'unknown';

/** One HEAD reflog line. */
export interface ReflogEntry {
  newSha: string;
  identName: string;
  identEmail: string;
  /** Everything after the tab: `<action>: <text>`. Empty when git wrote none. */
  message: string;
}

/** The parts of a commit the classification reads. */
export interface CommitIdentity {
  authorEmail: string | null;
  committerName: string | null;
  committerEmail: string | null;
}

const REFLOG_HEAD =
  /^([0-9a-f]{40}) ([0-9a-f]{40}) (.*) <([^>]*)> (\d+) ([+-]\d{4})$/;

/** Parse one reflog line, or null when it isn't one. */
export function parseReflogLine(line: string): ReflogEntry | null {
  const tab = line.indexOf('\t');
  const head = tab < 0 ? line : line.slice(0, tab);
  const match = REFLOG_HEAD.exec(head.trimEnd());
  if (!match) return null;
  return {
    newSha: match[2],
    identName: match[3],
    identEmail: match[4],
    message: tab < 0 ? '' : line.slice(tab + 1).trimEnd(),
  };
}

type ActionKind = 'made' | 'replayed' | 'pulled' | 'amend' | 'unknown';

// The step a rebase writes in parentheses at the end of its action:
// `rebase (pick)`, `pull --rebase origin main (start)`.
const REBASE_STEP = /\(([a-z-]+)\)$/;
const REBASE_ARRIVAL_STEPS = new Set(['start', 'finish', 'abort']);

function mergeOutcome(text: string): ActionKind {
  if (text.startsWith('Fast-forward')) return 'pulled';
  if (text.startsWith('Merge made by')) return 'made';
  return 'unknown';
}

function rebaseStep(action: string): ActionKind {
  const step = REBASE_STEP.exec(action)?.[1];
  if (step === undefined) return 'unknown';
  return REBASE_ARRIVAL_STEPS.has(step) ? 'pulled' : 'replayed';
}

/** What a reflog message's action says about the line's new SHA. */
export function classifyReflogAction(message: string): ActionKind {
  const colon = message.indexOf(': ');
  const action = colon < 0 ? message : message.slice(0, colon);
  const text = colon < 0 ? '' : message.slice(colon + 2);
  switch (action) {
    case 'commit':
    case 'commit (initial)':
    case 'commit (merge)':
      return 'made';
    case 'commit (amend)':
      return 'amend';
    case 'commit (cherry-pick)':
    case 'cherry-pick':
    case 'revert':
    case 'am':
      return 'replayed';
    default:
      break;
  }
  const command = action.split(' ')[0];
  switch (command) {
    case 'merge':
      return mergeOutcome(text);
    case 'pull':
      return REBASE_STEP.test(action) ? rebaseStep(action) : mergeOutcome(text);
    case 'rebase':
      return rebaseStep(action);
    case 'checkout':
    case 'reset':
    case 'clone':
      return 'pulled';
    default:
      return 'unknown';
  }
}

function sameEmail(a: string | null, b: string | null): boolean {
  return (
    a != null && b != null && a.trim().toLowerCase() === b.trim().toLowerCase()
  );
}

/**
 * How the commit the reflog entry names reached this machine. Null entry:
 * `unknown`. An amend is `made` when the commit's author email is its
 * committer email, otherwise `replayed`, so amending someone else's commit
 * never makes it this machine's own.
 */
export function commitArrival(
  entry: ReflogEntry | null,
  commit: CommitIdentity,
): CommitArrival {
  if (entry === null) return 'unknown';
  const kind = classifyReflogAction(entry.message);
  if (kind === 'pulled' || kind === 'unknown') return kind;
  const committedHere =
    commit.committerName === entry.identName &&
    sameEmail(commit.committerEmail, entry.identEmail);
  if (!committedHere) return 'unknown';
  if (kind === 'amend') {
    return sameEmail(commit.authorEmail, commit.committerEmail)
      ? 'made'
      : 'replayed';
  }
  return kind;
}

// How much of the reflog's end to search for a commit's line. HEAD's reflog
// grows by one line per HEAD move; 1 MB holds thousands of them.
const REFLOG_TAIL_BYTES = 1024 * 1024;

/**
 * The first line in the end of the HEAD reflog whose new SHA is `sha`, the
 * one that brought the commit here. A later line for the same SHA (a
 * checkout back to it, a rebase's finish) only moves HEAD to it again. Null
 * when no line names it or the reflog can't be read.
 */
export function findReflogEntry(
  reflogPath: string,
  sha: string,
): ReflogEntry | null {
  let fd: number | undefined;
  try {
    const size = statSync(reflogPath).size;
    const start = Math.max(0, size - REFLOG_TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    fd = openSync(reflogPath, 'r');
    let read = 0;
    while (read < buf.length) {
      const n = readSync(fd, buf, read, buf.length - read, start + read);
      if (n === 0) break;
      read += n;
    }
    const lines = buf.toString('utf8', 0, read).split('\n');
    // A partial first line when the read starts mid-file never parses.
    for (const line of lines) {
      const entry = parseReflogLine(line);
      if (entry?.newSha === sha) return entry;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}
