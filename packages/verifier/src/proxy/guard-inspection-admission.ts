// SPDX-License-Identifier: Apache-2.0

/**
 * Admission for Guard candidate judgements on this Verifier (#2478).
 *
 * A candidate is a server's whole listing, up to the byte cap: about 3 s
 * of CPU at worst under every content policy (3.7 s as a combined form),
 * against a message's milliseconds. The Verifier is shared, and one
 * organization's server chooses what it lists and, through call errors and
 * every-call checks, how often it is judged. So at most `perOrganization`
 * candidates of one organization, and `perVerifier` in all, are judged at
 * once. One more is not queued: it is refused at once with the signed
 * `evaluation_busy`, and the Worker asks again inside its own deadline. By
 * then the route has read and hashed the whole body (it must, to check the
 * body is the one the management token authorizes) and the envelope line
 * is parsed and checked; the parts' digests, the parts themselves and the
 * policy read are all skipped. Messages are never counted or refused here.
 *
 * The gate is module state: one per Node process on Fargate, and one per
 * isolate on Cloudflare, where Durable Object instances that share an
 * isolate share it. That is the right unit: one isolate is one thread, and
 * the limit is on judgements sharing a thread.
 *
 * Every slot is given back when its request ends, whatever the ending: a
 * verdict, a refusal, an error, an abort. A slot whose request never ends
 * (a runtime that drops a request's continuation when its client goes) is
 * reclaimed after `leaseMs`, longer than any judgement can run, so a lost
 * slot can't lock an organization out for longer than that.
 */

/** Candidate judgements one organization may have running at once. */
export const GUARD_CANDIDATES_PER_ORGANIZATION = 1;
/**
 * Candidate judgements this Verifier runs at once, across organizations.
 * Two, so an admitted listing shares the thread with one other at most:
 * an honest listing of 375 tools (about the cap) beside a hostile one at
 * the cap of the slowest text takes about 5 s of CPU, 10 s on a CPU twice
 * as slow, inside the 12 s the Worker keeps for it (BUSY_RETRY). At three
 * it took about 7.7 s (15 s), at four about 10 s: an honest server would
 * time out, and its delay grow, where at two it is told busy and asked
 * again (load.test.ts).
 */
export const GUARD_CANDIDATES_PER_VERIFIER = 2;
/**
 * A slot not given back after this long is reclaimed. A judgement ends
 * well before: the policy read times out at 5 s, the budget stops the work
 * at 15 s, and the Worker stops waiting at 20 s.
 */
export const GUARD_ADMISSION_LEASE_MS = 60_000;

export interface GuardAdmission {
  /** Give the slot back. Safe to call more than once. */
  release(): void;
}

interface Slot {
  organizationId: string;
  takenAt: number;
}

export interface GuardAdmissionLimits {
  perOrganization: number;
  perVerifier: number;
  leaseMs: number;
}

export interface GuardAdmissionGate {
  /** A slot for one candidate of this organization, or null when busy. */
  admit(organizationId: string): GuardAdmission | null;
  /** Slots held now, in all and for one organization. For tests. */
  held(organizationId?: string): number;
}

export function guardAdmissionGate(
  limits: GuardAdmissionLimits = {
    perOrganization: GUARD_CANDIDATES_PER_ORGANIZATION,
    perVerifier: GUARD_CANDIDATES_PER_VERIFIER,
    leaseMs: GUARD_ADMISSION_LEASE_MS,
  },
  clock: () => number = () => Date.now(),
): GuardAdmissionGate {
  const slots = new Set<Slot>();
  const reclaim = (now: number) => {
    for (const slot of slots) {
      if (now - slot.takenAt >= limits.leaseMs) slots.delete(slot);
    }
  };
  const count = (organizationId?: string) => {
    if (organizationId === undefined) return slots.size;
    let n = 0;
    for (const slot of slots) if (slot.organizationId === organizationId) n++;
    return n;
  };
  return {
    admit(organizationId) {
      const now = clock();
      reclaim(now);
      if (
        slots.size >= limits.perVerifier ||
        count(organizationId) >= limits.perOrganization
      ) {
        return null;
      }
      const slot: Slot = { organizationId, takenAt: now };
      slots.add(slot);
      return { release: () => void slots.delete(slot) };
    },
    held(organizationId) {
      reclaim(clock());
      return count(organizationId);
    },
  };
}

/** This Verifier's gate: one per process, shared by every request. */
export const guardCandidateAdmission: GuardAdmissionGate = guardAdmissionGate();
