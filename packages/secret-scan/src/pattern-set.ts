// SPDX-License-Identifier: Apache-2.0

import { PUSH_SCAN_CATEGORIES, type SecretCategory } from './categories';

/**
 * Which pattern set a push scan ran (internal design notes,
 * section 1). Every report carries it, and Management counts a result only
 * when it was built with that version and digest (section 6).
 *
 * The digest is the SHA-256, in hex, of `patternSetCanonicalJson()`. It is a
 * constant here so this entry point needs no Node API; a unit test recomputes
 * it. Raise `version` and set the new digest whenever a pushed category's
 * expression changes, and also when the scanner changes what counts as an
 * added line. Then append the new pair to `KNOWN_SECRET_SCAN_PATTERN_SETS`.
 */

export const SECRET_SCAN_PATTERN_SET_ID = 'spellguard-secrets';

export interface SecretScanPatternSet {
  readonly id: typeof SECRET_SCAN_PATTERN_SET_ID;
  readonly version: number;
  /** SHA-256 hex of the canonical JSON of the pushed categories. */
  readonly digest: string;
}

export interface KnownPatternSetVersion {
  readonly version: number;
  readonly digest: string;
}

export const SECRET_SCAN_PATTERN_SET: SecretScanPatternSet = Object.freeze({
  id: SECRET_SCAN_PATTERN_SET_ID,
  version: 1,
  digest: 'ad555fbb1eae7b5035c3710747888594748673502c939ea83df8b1f57fdacacf',
});

/**
 * Every version this build knows, oldest first. Append only: an entry, once
 * shipped, never changes or leaves, because stored reports name it.
 */
export const KNOWN_SECRET_SCAN_PATTERN_SETS: readonly KnownPatternSetVersion[] =
  Object.freeze([
    Object.freeze({
      version: 1,
      digest: SECRET_SCAN_PATTERN_SET.digest,
    }),
  ]);

/**
 * The lowest version whose results Management counts. Raising it makes older
 * plugins' reports stop counting, so it is a deliberate change (section 6).
 */
export const MIN_ACCEPTED_PATTERN_SET_VERSION = 1;

/**
 * The canonical JSON the digest covers: each pushed category, in order, as
 * its id, its expression's source and its flags.
 */
export function patternSetCanonicalJson(
  categories: readonly SecretCategory[] = PUSH_SCAN_CATEGORIES,
): string {
  return JSON.stringify(
    categories.map((category) => ({
      id: category.id,
      source: category.pattern.source,
      flags: category.pattern.flags,
    })),
  );
}

export type PatternSetStanding =
  /** Built with this version and digest, at or above the minimum. */
  | 'accepted'
  /** Built with it, but below the minimum. */
  | 'outdated'
  /** A version this build doesn't know, or a known one with another digest. */
  | 'unknown';

/** How this build reads a report's pattern set. */
export function patternSetStanding(reported: {
  id: string;
  version: number;
  digest: string;
}): PatternSetStanding {
  if (reported.id !== SECRET_SCAN_PATTERN_SET_ID) return 'unknown';
  const known = KNOWN_SECRET_SCAN_PATTERN_SETS.find(
    (entry) => entry.version === reported.version,
  );
  if (!known || known.digest !== reported.digest) return 'unknown';
  return reported.version >= MIN_ACCEPTED_PATTERN_SET_VERSION
    ? 'accepted'
    : 'outdated';
}

/** Whether this build knows `version` but under a different digest. */
export function isKnownVersionWithOtherDigest(reported: {
  id: string;
  version: number;
  digest: string;
}): boolean {
  if (reported.id !== SECRET_SCAN_PATTERN_SET_ID) return false;
  const known = KNOWN_SECRET_SCAN_PATTERN_SETS.find(
    (entry) => entry.version === reported.version,
  );
  return known !== undefined && known.digest !== reported.digest;
}
