// SPDX-License-Identifier: Apache-2.0

/**
 * PostToolUse hook helper — records `Edit` and `Write` tool calls into the
 * local SQLite edit store as `reported` rows: the tool said what it changed.
 *
 * This is invoked by `runPostToolUse` (post-tool-use-observation.ts) for
 * every PostToolUse event. We filter to just `Edit`/`Write` here so the
 * caller can unconditionally delegate; non-Edit/Write tool names are a
 * no-op.
 *
 * Attribution credits a row with the lines it added relative to
 * contentBefore, so contentBefore must be what the file held before:
 *   - Write: the file's previous content (`writeBaseline`). It used to be
 *     '', which credited every line of a rewritten file to the writer,
 *     another agent's included (#2087).
 *   - Edit: the whole file before and after when Claude Code reports the
 *     previous content (`originalFile`); otherwise just old_string and
 *     new_string, marked as a `fragment` so no later baseline mistakes them
 *     for the whole file (#2082).
 *   - Either, when the file on disk no longer holds what the tool wrote
 *     (another agent changed it before this hook ran): the row keeps the
 *     content the tool reported but is a `fragment`, so it never ends a later
 *     baseline scan as the file's latest whole content.
 *
 * Each row also records when its change landed: the file's mtime right after
 * the tool wrote it. That is what decides whether it contests another
 * agent's inferred claim (`edit-contest.ts`).
 *
 * If the resulting before/after are identical (replay, dry-run, etc.) we
 * skip the record entirely so the diff-overlap algorithm has a
 * clean stream of real changes to work with.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { relative } from 'node:path';
import { baselineContent } from '../lib/edit-baseline';
import {
  type Interval,
  STRUCTURED_RECORD_LATENCY_MS,
  claimInterval,
  isInferred,
  overlaps,
} from '../lib/edit-contest';
import type { EditRecord, openEditStore } from '../lib/edit-store';

type Store = ReturnType<typeof openEditStore>;

export interface SessionContext {
  sessionId: string;
  agentId: string;
  workingDir: string;
}

export interface ToolInput {
  file_path?: string;
  old_string?: string;
  new_string?: string;
  replace_all?: boolean;
  content?: string;
}

/**
 * The parts of an Edit or Write PostToolUse result read here. Claude Code
 * documents `type` (`create` / `update`) and `originalFile`, the file's
 * previous content (null for a new file, and for one too large to diff).
 * `staged` (held for review, nothing written) appears only in newer SDK
 * typings. Other hosts may send nothing, or a string.
 */
interface ToolResult {
  type?: unknown;
  originalFile?: unknown;
  staged?: unknown;
  userModified?: unknown;
}

function asToolResult(toolResponse: unknown): ToolResult {
  return toolResponse !== null && typeof toolResponse === 'object'
    ? (toolResponse as ToolResult)
    : {};
}

/** The file's content at HEAD, or null when HEAD has no such file. */
function defaultReadHeadContent(
  workingDir: string,
  relPath: string,
): string | null {
  try {
    return execFileSync('git', ['show', `HEAD:${relPath}`], {
      cwd: workingDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function defaultReadFileText(absPath: string): string | null {
  try {
    return readFileSync(absPath, 'utf8');
  } catch {
    return null;
  }
}

function defaultReadMtimeMs(absPath: string): number | null {
  try {
    return statSync(absPath).mtimeMs;
  } catch {
    return null;
  }
}

export interface RecordEditDeps {
  /** The file's content at HEAD, or null when HEAD has none. */
  readHeadContent?: (workingDir: string, relPath: string) => string | null;
  /** The file's mtime in ms, or null when it can't be read. */
  readMtimeMs?: (absPath: string) => number | null;
  /** The file's content, or null when it can't be read. */
  readFileText?: (absPath: string) => string | null;
  /** Current time in ms. */
  nowMs?: number;
}

/**
 * When the tool's change landed: the file's mtime just after the write, or,
 * when that can't be read, the hook's start-up before now.
 */
function writeLanding(
  absPath: string,
  deps: Required<RecordEditDeps>,
): Interval {
  const mtime = deps.readMtimeMs(absPath);
  return mtime === null
    ? { start: deps.nowMs - STRUCTURED_RECORD_LATENCY_MS, end: deps.nowMs }
    : { start: mtime, end: mtime };
}

/**
 * The file's content before a Write. Claude Code reports it as
 * `originalFile`, and a `create` had none. Without either (an older Claude
 * Code, another host, a file too large to diff), the stored baseline
 * (`edit-baseline.ts`) stands in, falling back to HEAD. Another agent's
 * inferred claim that could have landed with this write is skipped: it may
 * already hold this write's lines, and measuring against it credited them to
 * nobody but that agent.
 */
async function writeBaseline(args: {
  store: Store;
  workingDir: string;
  relPath: string;
  agentId: string;
  result: ToolResult;
  landing: Interval;
  readHeadContent: (workingDir: string, relPath: string) => string | null;
}): Promise<string> {
  const { result } = args;
  if (typeof result.originalFile === 'string') return result.originalFile;
  if (result.type === 'create') return '';
  const history = await args.store.queryFileHistory({
    workingDir: args.workingDir,
    filePath: args.relPath,
  });
  return baselineContent(history, {
    exclude: (row: EditRecord) =>
      row.agentId !== args.agentId &&
      isInferred(row) &&
      overlaps(claimInterval(row), args.landing),
    headContent: () => args.readHeadContent(args.workingDir, args.relPath),
  });
}

/**
 * An Edit's whole-file before and after, from Claude Code's `originalFile`;
 * null when it is absent or does not hold old_string.
 */
function wholeFileEdit(
  result: ToolResult,
  input: ToolInput,
): { before: string; after: string } | null {
  const original = result.originalFile;
  const oldString = input.old_string ?? '';
  if (typeof original !== 'string' || oldString === '') return null;
  // A change the user edited before accepting may not be new_string; the
  // whole file rebuilt from it would not match the disk.
  if (result.userModified === true) return null;
  if (!original.includes(oldString)) return null;
  const newString = input.new_string ?? '';
  // Claude Code deletes a whole line: an empty new_string for an old_string
  // that does not end its line takes the line break after it too.
  const target =
    newString === '' &&
    !oldString.endsWith('\n') &&
    original.includes(`${oldString}\n`)
      ? `${oldString}\n`
      : oldString;
  const after = input.replace_all
    ? original.split(target).join(newString)
    : original.replace(target, () => newString);
  return { before: original, after };
}

function withDefaults(deps?: RecordEditDeps): Required<RecordEditDeps> {
  return {
    readHeadContent: deps?.readHeadContent ?? defaultReadHeadContent,
    readMtimeMs: deps?.readMtimeMs ?? defaultReadMtimeMs,
    readFileText: deps?.readFileText ?? defaultReadFileText,
    nowMs: deps?.nowMs ?? Date.now(),
  };
}

/**
 * True when the file on disk no longer holds what the tool wrote: something
 * changed it between the write and this hook. Line endings and a byte-order
 * mark are not differences (Claude Code reports a file's original content
 * with LF endings and writes it back with its own).
 */
function movedPast(onDisk: string | null, written: string): boolean {
  if (onDisk === null) return false;
  return comparable(onDisk) !== comparable(written);
}

function comparable(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

export async function recordEditFromToolUse(input: {
  store: Store;
  sessionContext: SessionContext;
  toolName: string;
  toolInput: ToolInput;
  /** PostToolUse's tool result; the file's previous content comes from it. */
  toolResponse?: unknown;
  deps?: RecordEditDeps;
}): Promise<void> {
  if (input.toolName !== 'Edit' && input.toolName !== 'Write') return;
  const absPath = input.toolInput.file_path;
  if (!absPath) return;
  const result = asToolResult(input.toolResponse);
  // Held for review rather than written: the file did not change.
  if (result.staged === true) return;

  const deps = withDefaults(input.deps);
  const { workingDir, agentId } = input.sessionContext;
  const relPath = relative(workingDir, absPath);
  const landing = writeLanding(absPath, deps);
  // The file as the hook finds it. When it no longer matches what the tool
  // wrote, something changed it in between: the row keeps the content the
  // tool reported but is a fragment, so it never ends a later baseline scan
  // as the file's latest whole content. An unreadable file (deleted or moved
  // since) keeps the row whole.
  const onDisk = deps.readFileText(absPath);
  const whole =
    input.toolName === 'Edit' ? wholeFileEdit(result, input.toolInput) : null;

  let contentBefore: string;
  let contentAfter: string;
  if (input.toolName === 'Write') {
    contentBefore = await writeBaseline({
      store: input.store,
      workingDir,
      relPath,
      agentId,
      result,
      landing,
      readHeadContent: deps.readHeadContent,
    });
    contentAfter = input.toolInput.content ?? '';
  } else {
    contentBefore = whole?.before ?? input.toolInput.old_string ?? '';
    contentAfter = whole?.after ?? input.toolInput.new_string ?? '';
  }
  if (contentBefore === contentAfter) return;

  // lineStart/lineEnd are not stored on EditRecord — they were previously
  // tracked as 1..N but only meaningful for full-file Write ops; misleading for
  // Edit substitutions. The diff-overlap algorithm walks contentAfter
  // text directly, so the columns were dead weight on every row.
  await input.store.record({
    workingDir,
    filePath: relPath,
    contentBefore,
    contentAfter,
    sessionId: input.sessionContext.sessionId,
    agentId,
    timestamp: new Date(deps.nowMs).toISOString(),
    origin: 'reported',
    // An Edit kept as its strings, or an Edit or Write the disk has moved past.
    fragment:
      whole === null && input.toolName === 'Edit'
        ? true
        : movedPast(onDisk, contentAfter),
    windowStart: new Date(landing.start).toISOString(),
    windowEnd: new Date(landing.end).toISOString(),
  });
}
