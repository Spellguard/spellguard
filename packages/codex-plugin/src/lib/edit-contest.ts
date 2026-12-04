// SPDX-License-Identifier: Apache-2.0

/**
 * Which of an agent's inferred edit rows other agents contest (#2082).
 *
 * Claude Code and Codex share one edit store. A row the Bash-edit capture
 * records is an INFERENCE: every file whose mtime falls inside the command's
 * window is taken to be the command's. When another agent changed the same
 * file inside that window, the change may be theirs, and nothing on disk says
 * whose it is. Whichever hook ran first used to claim it.
 *
 * Every row says when its change could have landed (`windowStart` to
 * `windowEnd`): a reported edit at the file's mtime just after the tool wrote
 * it, an inferred one anywhere in its command's real window. An inferred claim
 * also says which changes it may have taken (`claimStart` to `windowEnd`,
 * slack included). It is CONTESTED, and gives its agent no credit, when
 * another agent's change landed in that interval and was not already in the
 * claim's baseline (recorded before the capture, landed before the command).
 * A reported row is never contested: the tool said what it changed.
 *
 * So when two agents change a file at the same time, inferred credit for it
 * goes to neither, while a reported edit keeps its credit. Crediting nobody
 * costs an attribution; crediting the wrong agent is a wrong one. Changes
 * that did not overlap in time contest nothing.
 */

import { posix } from 'node:path';
import type { EditSpan } from './edit-store';

/**
 * How long after a reported edit lands its PostToolUse row may be recorded:
 * the hook process's start-up. Used for rows that carry no landing interval
 * (written by an older plugin), and as the most the emitter waits for one.
 */
export const STRUCTURED_RECORD_LATENCY_MS = 3_000;

/** How recently another agent must have edited for the emitter to wait. */
const OTHER_AGENT_ACTIVE_MS = 10 * 60 * 1000;

export function fileKey(path: string): string {
  return posix.normalize(path).replace(/^\.\//, '');
}

export interface Interval {
  start: number;
  end: number;
}

/** When a row's change could have landed, in ms; null when unreadable. */
export function landingInterval(row: EditSpan): Interval | null {
  const recorded = Date.parse(row.timestamp);
  const start = row.windowStart
    ? Date.parse(row.windowStart)
    : recorded - STRUCTURED_RECORD_LATENCY_MS;
  const end = row.windowEnd ? Date.parse(row.windowEnd) : recorded;
  return Number.isNaN(start) || Number.isNaN(end) ? null : { start, end };
}

/** True when two intervals share a moment; an unreadable one overlaps all. */
export function overlaps(a: Interval | null, b: Interval | null): boolean {
  if (!a || !b) return true;
  return a.start <= b.end && b.start <= a.end;
}

export function isInferred(row: EditSpan): boolean {
  return row.origin === 'inferred';
}

/**
 * The changes an inferred row may have taken as its own: from the earliest
 * mtime its capture accepted (slack included) to the end of its command.
 * For any other row, when its own change landed.
 */
export function claimInterval(row: EditSpan): Interval | null {
  const landing = landingInterval(row);
  if (!landing || !row.claimStart) return landing;
  const start = Date.parse(row.claimStart);
  return Number.isNaN(start) ? null : { start, end: landing.end };
}

/**
 * True when another agent's row was already in an inferred row's baseline:
 * visible to the capture's baseline read (its id at or below the claim's
 * `baselineSeenId`), with its change landed before the command started. The
 * capture measured against it, so it took none of its lines, whatever the
 * slack says. Visibility is decided by row id, not by clock: a row is
 * stamped when its hook starts, which can be before a slower insert that the
 * read never saw.
 */
function inBaseline(other: EditSpan, row: EditSpan): boolean {
  if (!wasVisibleTo(other, row)) return false;
  const otherLanding = landingInterval(other);
  const realStart = landingInterval(row)?.start;
  return (
    otherLanding !== null &&
    realStart !== undefined &&
    otherLanding.end < realStart
  );
}

function wasVisibleTo(other: EditSpan, row: EditSpan): boolean {
  const seen = row.baselineSeenId;
  return seen != null && other.id != null && other.id <= seen;
}

/**
 * True when `row` is an inferred row and another agent's change to the same
 * file (`sameFile`) may be in its claim: it landed in the claim's interval
 * and was not already in the row's baseline.
 */
export function isContested(row: EditSpan, sameFile: EditSpan[]): boolean {
  if (!isInferred(row)) return false;
  const claim = claimInterval(row);
  return sameFile.some(
    (other) =>
      other.agentId !== row.agentId &&
      overlaps(claim, landingInterval(other)) &&
      !inBaseline(other, row),
  );
}

function groupByFile(spans: EditSpan[]): Map<string, EditSpan[]> {
  const byFile = new Map<string, EditSpan[]>();
  for (const span of spans) {
    const key = fileKey(span.filePath);
    const list = byFile.get(key);
    if (list) list.push(span);
    else byFile.set(key, [span]);
  }
  return byFile;
}

/** `rows` without the ones other agents contest; see the module header. */
export function uncontestedEdits<T extends EditSpan>(
  rows: T[],
  spans: EditSpan[],
): T[] {
  const byFile = groupByFile(spans);
  return rows.filter(
    (row) => !isContested(row, byFile.get(fileKey(row.filePath)) ?? []),
  );
}

/**
 * How long to wait before reading the spans that can contest `agentId`'s
 * rows. A commit made in the same command as a capture is reported right
 * after it, possibly before another agent's PostToolUse has recorded an edit
 * that landed in the capture's window. Waiting out that hook's start-up lets
 * the edit contest the claim. Only when another agent is active in the
 * repository and the newest inferred row is that recent; otherwise 0.
 */
export function contestSettleDelayMs(
  own: EditSpan[],
  spans: EditSpan[],
  agentId: string,
  nowMs: number,
): number {
  let newestInferredEnd = Number.NEGATIVE_INFINITY;
  for (const row of own) {
    if (!isInferred(row)) continue;
    const end = landingInterval(row)?.end ?? Number.NEGATIVE_INFINITY;
    newestInferredEnd = Math.max(newestInferredEnd, end);
  }
  const settlesAt = newestInferredEnd + STRUCTURED_RECORD_LATENCY_MS;
  if (!(settlesAt > nowMs)) return 0;
  const otherActive = spans.some(
    (span) =>
      span.agentId !== agentId &&
      nowMs - Date.parse(span.timestamp) < OTHER_AGENT_ACTIVE_MS,
  );
  return otherActive
    ? Math.min(settlesAt - nowMs, STRUCTURED_RECORD_LATENCY_MS)
    : 0;
}
