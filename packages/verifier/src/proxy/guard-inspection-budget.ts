// SPDX-License-Identifier: Apache-2.0

/**
 * A time budget for one Guard inspection on the Verifier.
 *
 * Inspection judges text an upstream MCP server chose, through engines some
 * of whose patterns cost more than linear time (#1849, #2421). Windows bound
 * what any one engine call can cost; this bounds the inspection as a whole,
 * by measuring, not by trusting the patterns. The work runs as steps (one
 * window, one set of policies); before each, the budget yields to the event
 * loop, so other requests and the requester's abort get their turn, and
 * refuses once the time measured inside the steps has passed the limit.
 * Past it the inspection answers `evaluation_unavailable`: Guard holds the
 * item and does not pass it.
 *
 * One step is never interrupted, so an inspection can overrun its budget by
 * at most one step. On a runtime whose clock stands still while code runs
 * (Cloudflare Workers), the measured time is low and the runtime's own CPU
 * limit is what stops the work; the yields still let other requests in.
 *
 * Message steps go first (#2478). A message is a call a host is waiting on,
 * a few steps at most; a candidate is a server's whole listing, hundreds.
 * So a candidate step that finds a message step waiting for its turn yields
 * again, for at most `GUARD_CANDIDATE_DEFERRAL_TURNS` turns. A message
 * arriving waits behind at most one turn of each candidate being judged
 * (below); after that each candidate takes at most one turn in every nine
 * while messages keep waiting. The bound keeps candidates moving under a
 * steady stream of messages, and keeps a waiting count that a dropped
 * request never lowered from costing more than those turns. A candidate
 * whose requester stops waiting stops at the next turn, deferred or not.
 *
 * Candidates share by work, not by step (#2478). One candidate's steps
 * can be far smaller than another's: a listing of hundreds of short tools
 * takes a few small steps a tool, a listing of one huge description one
 * window-sized step at a time. Yielding before every step would give each
 * the same number of steps, so the many-tool listing would run at the
 * pace of the other's windows. A candidate step therefore takes a turn
 * only once the steps since its last turn have taken
 * `GUARD_CANDIDATE_TURN_MS` of measured time or covered
 * `GUARD_CANDIDATE_TURN_BYTES` of text. Where the clock moves (Node), time
 * decides, so every candidate gets about the same time per turn whatever
 * its steps are like. Where it stands still while code runs (Cloudflare),
 * text does, and a step counts for at least
 * `GUARD_CANDIDATE_STEP_FLOOR_BYTES`: its fixed cost, a call through every
 * policy, doesn't show in a few bytes of text. On Node a turn is about
 * one window of the slowest text's work; on Cloudflare it is at most 4 KiB
 * of text or eight small steps. A single step is never split, so a message
 * may also wait behind one whole step: one part's text, or the scanner's
 * whole-text rules.
 */

/** Measured work one message inspection may do. The Worker waits 5 s. */
export const GUARD_MESSAGE_BUDGET_MS = 4_000;
/**
 * Measured work one candidate inspection may do. The Worker waits 20 s; a
 * candidate at the byte cap of the slowest text measured, under every
 * content policy in the catalog, takes about 3 s of CPU.
 */
export const GUARD_CANDIDATE_BUDGET_MS = 15_000;

/** The budget is spent, or the requester stopped waiting. */
export class InspectionBudgetSpent extends Error {}

/** Whose steps these are: a message's go before a candidate's. */
export type InspectionKind = 'message' | 'candidate';

/** Message steps waiting for their turn, across every inspection. */
let messageStepsWaiting = 0;

/** Turns a candidate step yields to waiting message steps before it runs anyway. */
export const GUARD_CANDIDATE_DEFERRAL_TURNS = 8;

/** Text a candidate's steps cover between turns: one scanner window. */
export const GUARD_CANDIDATE_TURN_BYTES = 4096;
/** Measured time a candidate's steps take between turns: about one window of the slowest text. */
export const GUARD_CANDIDATE_TURN_MS = 10;
/** The least text one candidate step counts for, for its fixed cost. */
export const GUARD_CANDIDATE_STEP_FLOOR_BYTES = 512;

export interface InspectionBudget {
  /**
   * Run one bounded step and count its time. Throws `InspectionBudgetSpent`
   * instead of running it when the budget is spent or the signal fired.
   * `bytes` is the text the step works on (a full turn's worth when not
   * given): a candidate takes a turn once its steps have taken a turn's
   * time or covered a turn's text. A message takes a turn before every
   * step.
   */
  step<T>(work: () => T | Promise<T>, bytes?: number): Promise<T>;
  /** Throws `InspectionBudgetSpent` when the last step took the budget. */
  check(): void;
  /** Milliseconds measured inside steps so far. */
  readonly spentMs: number;
}

const nextTurn: () => Promise<void> =
  typeof setImmediate === 'function'
    ? () => new Promise((resolve) => setImmediate(resolve))
    : () => new Promise((resolve) => setTimeout(resolve, 0));

export function inspectionBudget(
  limitMs: number,
  signal: AbortSignal,
  options: { kind?: InspectionKind; clock?: () => number } = {},
): InspectionBudget {
  const { kind = 'candidate', clock = () => performance.now() } = options;
  let spentMs = 0;
  // Since the last turn. The first step takes a turn.
  let covered = GUARD_CANDIDATE_TURN_BYTES;
  let tookMs = 0;
  const check = () => {
    if (signal.aborted || spentMs > limitMs) throw new InspectionBudgetSpent();
  };
  return {
    async step(work, bytes = GUARD_CANDIDATE_TURN_BYTES) {
      check();
      if (kind === 'message') {
        messageStepsWaiting += 1;
        try {
          await nextTurn();
        } finally {
          messageStepsWaiting -= 1;
        }
      } else if (
        covered >= GUARD_CANDIDATE_TURN_BYTES ||
        tookMs >= GUARD_CANDIDATE_TURN_MS
      ) {
        covered = 0;
        tookMs = 0;
        await nextTurn();
        for (
          let turns = 0;
          messageStepsWaiting > 0 && turns < GUARD_CANDIDATE_DEFERRAL_TURNS;
          turns++
        ) {
          check();
          await nextTurn();
        }
      }
      check();
      const start = clock();
      try {
        return await work();
      } finally {
        const took = clock() - start;
        spentMs += took;
        tookMs += took;
        covered += Math.max(bytes, GUARD_CANDIDATE_STEP_FLOOR_BYTES);
      }
    },
    check,
    get spentMs() {
      return spentMs;
    },
  };
}

/** Run a generator's steps under the budget, one step per `next()`, each covering `bytes`. */
export async function runSteps<T>(
  steps: Generator<unknown, T, undefined>,
  budget: InspectionBudget,
  bytes?: number,
): Promise<T> {
  for (;;) {
    const step = await budget.step(() => steps.next(), bytes);
    if (step.done) return step.value;
  }
}
