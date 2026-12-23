// SPDX-License-Identifier: Apache-2.0

/**
 * Reads the output of the `git log -p --cc` the scanner runs, one line at a
 * time, and reports each commit, each file and each added line
 * (internal design notes, section 2).
 *
 * It splits hunks by their headers' line counts, never by guessing from a
 * line's first character, so an added line whose text starts with `++` or
 * `+++` is read as text and can't end a file section or start a new one.
 *
 * Combined diffs of merges have one prefix column per parent. A line is added
 * only when every column is `+`: new against every parent. Lines a merge took
 * from one parent unchanged are not the merge's own.
 */

/** The line the scanner's `--format` writes before each commit's diff. */
export const COMMIT_MARKER = '\u0000SGCOMMIT ';

/** The `--format` value that writes `COMMIT_MARKER`, the SHA and the parents. */
export const COMMIT_FORMAT = '%x00SGCOMMIT %H %P';

export interface DiffHandlers {
  commit(sha: string, parents: readonly string[]): void;
  /** A file section's path after the commit; null when it is deleted. */
  file(path: string | null): void;
  /** One added line's text, without its prefix columns or newline. */
  added(text: string): void;
}

interface Hunk {
  /** Lines still to come from each parent's side. */
  parents: number[];
  /** Lines still to come from the commit's side. */
  result: number;
}

const NORMAL_HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const COMBINED_HUNK = /^(@{3,}) ((?:-\d+(?:,\d+)? )+)\+\d+(?:,(\d+))? @{3,}/;
const HEX_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export class DiffParseError extends Error {}

/**
 * Feed it lines with `line()`, without their newline. It throws
 * `DiffParseError` when the output doesn't follow git's format; the caller
 * then treats the commit as not scanned.
 */
export class DiffParser {
  private hunk: Hunk | null = null;

  constructor(private readonly handlers: DiffHandlers) {}

  /** Whether a hunk is still open, so the output so far is incomplete. */
  get inHunk(): boolean {
    return this.hunk !== null;
  }

  line(text: string): void {
    if (this.hunk) {
      this.hunkLine(text);
      return;
    }
    if (text.startsWith(COMMIT_MARKER)) {
      const words = text.slice(COMMIT_MARKER.length).split(' ');
      const [sha, ...parents] = words.filter((word) => word !== '');
      if (!sha || !HEX_SHA.test(sha) || !parents.every((p) => HEX_SHA.test(p)))
        throw new DiffParseError('unreadable commit line');
      this.handlers.commit(sha, parents);
      return;
    }
    if (text.startsWith('diff --git ') || text.startsWith('diff --cc ')) {
      // The path comes from `+++`; a section without one adds no lines.
      this.handlers.file(null);
      return;
    }
    if (text.startsWith('+++ ')) {
      this.handlers.file(postImagePath(text.slice(4)));
      return;
    }
    if (text.startsWith('@@')) {
      this.hunk = parseHunkHeader(text);
      if (this.hunk.result === 0 && this.hunk.parents.every((n) => n === 0))
        this.hunk = null;
    }
    // Anything else between hunks is a header line (index, mode, rename,
    // `---`), a blank line after the commit line, or a no-newline marker.
  }

  private hunkLine(text: string): void {
    const hunk = this.hunk as Hunk;
    // "\ No newline at end of file" follows a line and isn't counted.
    if (text.startsWith('\\')) return;
    const columns = hunk.parents.length;
    if (text.length < columns)
      throw new DiffParseError('hunk line shorter than its prefix');
    const prefix = text.slice(0, columns);
    let removed = false;
    let addedToAll = true;
    for (const mark of prefix) {
      if (mark === '-') removed = true;
      else if (mark !== '+' && mark !== ' ')
        throw new DiffParseError('unexpected hunk line prefix');
      if (mark !== '+') addedToAll = false;
    }
    if (removed) {
      // In a parent, not in the commit: counts for each `-` column.
      for (let column = 0; column < columns; column++) {
        if (prefix[column] === '-') hunk.parents[column]--;
      }
    } else {
      // In the commit: counts for the commit, and for each parent that has
      // it too (a space in that parent's column).
      hunk.result--;
      for (let column = 0; column < columns; column++) {
        if (prefix[column] === ' ') hunk.parents[column]--;
      }
      if (addedToAll) this.handlers.added(text.slice(columns));
    }
    if (hunk.result < 0 || hunk.parents.some((n) => n < 0))
      throw new DiffParseError('hunk longer than its header says');
    if (hunk.result === 0 && hunk.parents.every((n) => n === 0))
      this.hunk = null;
  }
}

function count(value: string | undefined): number {
  return value === undefined ? 1 : Number.parseInt(value, 10);
}

function parseHunkHeader(text: string): Hunk {
  const normal = NORMAL_HUNK.exec(text);
  if (normal) {
    return { parents: [count(normal[1])], result: count(normal[2]) };
  }
  const combined = COMBINED_HUNK.exec(text);
  if (combined) {
    const columns = combined[1].length - 1;
    const parents = combined[2]
      .trim()
      .split(' ')
      .map((range) => count(range.split(',')[1]));
    if (parents.length !== columns)
      throw new DiffParseError(
        'combined hunk header with a wrong parent count',
      );
    return { parents, result: count(combined[3]) };
  }
  throw new DiffParseError('unreadable hunk header');
}

/**
 * The path in a `+++` line: `b/<path>`, a C-quoted `"b/<path>"`, or
 * `/dev/null` for a deleted file. git ends the line with a tab when the
 * path holds a space, for patch tools. A tab inside a path is always
 * quoted as `\t`, so a raw trailing tab is never part of the name.
 */
export function postImagePath(line: string): string | null {
  const field = line.endsWith('\t') ? line.slice(0, -1) : line;
  if (field === '/dev/null') return null;
  const path = field.startsWith('"') ? unquoteC(field) : field;
  if (!path.startsWith('b/'))
    throw new DiffParseError('post-image path without the b/ prefix');
  return path.slice(2);
}

const C_ESCAPES: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92,
};

/**
 * Undo git's C-style quoting of a path: escapes and octal bytes, which are
 * UTF-8 when the name is. Throws on anything else.
 */
export function unquoteC(quoted: string): string {
  if (!quoted.startsWith('"') || !quoted.endsWith('"') || quoted.length < 2)
    throw new DiffParseError('unbalanced quoted path');
  const body = quoted.slice(1, -1);
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  let runStart = 0;
  const flushRun = (end: number) => {
    if (end > runStart)
      bytes.push(...encoder.encode(body.slice(runStart, end)));
  };
  let index = 0;
  while (index < body.length) {
    if (body[index] !== '\\') {
      index++;
      continue;
    }
    flushRun(index);
    const next = body[index + 1];
    if (next === undefined) throw new DiffParseError('dangling escape');
    if (Object.hasOwn(C_ESCAPES, next)) {
      bytes.push(C_ESCAPES[next]);
      index += 2;
    } else if (/^[0-3][0-7]{2}$/.test(body.slice(index + 1, index + 4))) {
      bytes.push(Number.parseInt(body.slice(index + 1, index + 4), 8));
      index += 4;
    } else {
      throw new DiffParseError('unknown escape in a quoted path');
    }
    runStart = index;
  }
  flushRun(body.length);
  return new TextDecoder().decode(new Uint8Array(bytes));
}
