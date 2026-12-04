import type { EditSpan } from './edit-store';
/**
 * How long after a reported edit lands its PostToolUse row may be recorded:
 * the hook process's start-up. Used for rows that carry no landing interval
 * (written by an older plugin), and as the most the emitter waits for one.
 */
export declare const STRUCTURED_RECORD_LATENCY_MS = 3000;
export declare function fileKey(path: string): string;
export interface Interval {
    start: number;
    end: number;
}
/** When a row's change could have landed, in ms; null when unreadable. */
export declare function landingInterval(row: EditSpan): Interval | null;
/** True when two intervals share a moment; an unreadable one overlaps all. */
export declare function overlaps(a: Interval | null, b: Interval | null): boolean;
export declare function isInferred(row: EditSpan): boolean;
/**
 * The changes an inferred row may have taken as its own: from the earliest
 * mtime its capture accepted (slack included) to the end of its command.
 * For any other row, when its own change landed.
 */
export declare function claimInterval(row: EditSpan): Interval | null;
/**
 * True when `row` is an inferred row and another agent's change to the same
 * file (`sameFile`) may be in its claim: it landed in the claim's interval
 * and was not already in the row's baseline.
 */
export declare function isContested(row: EditSpan, sameFile: EditSpan[]): boolean;
/** `rows` without the ones other agents contest; see the module header. */
export declare function uncontestedEdits<T extends EditSpan>(rows: T[], spans: EditSpan[]): T[];
/**
 * How long to wait before reading the spans that can contest `agentId`'s
 * rows. A commit made in the same command as a capture is reported right
 * after it, possibly before another agent's PostToolUse has recorded an edit
 * that landed in the capture's window. Waiting out that hook's start-up lets
 * the edit contest the claim. Only when another agent is active in the
 * repository and the newest inferred row is that recent; otherwise 0.
 */
export declare function contestSettleDelayMs(own: EditSpan[], spans: EditSpan[], agentId: string, nowMs: number): number;
