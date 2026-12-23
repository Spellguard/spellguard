// SPDX-License-Identifier: Apache-2.0

/**
 * The secret categories and the line scanner, shared by the Verifier's
 * `secrets` policy type, the plugins' push scan and Management's merge check
 * rule (internal design notes). This entry point uses no Node API,
 * so a Worker can import it. The git reader is `@spellguard/secret-scan/git`.
 */

export {
  PUSH_SCAN_CATEGORIES,
  PUSH_SCAN_RULE_IDS,
  SECRET_CATEGORIES,
  SECRET_CATEGORY_IDS,
  type SecretCategory,
  type SecretCategoryId,
  isPushScanRuleId,
  secretCategory,
} from './categories';
export {
  KNOWN_SECRET_SCAN_PATTERN_SETS,
  type KnownPatternSetVersion,
  MIN_ACCEPTED_PATTERN_SET_VERSION,
  type PatternSetStanding,
  SECRET_SCAN_PATTERN_SET,
  SECRET_SCAN_PATTERN_SET_ID,
  type SecretScanPatternSet,
  isKnownVersionWithOtherDigest,
  patternSetCanonicalJson,
  patternSetStanding,
} from './pattern-set';
export {
  COMMIT_SCAN_OUTCOMES,
  type CommitScanCounts,
  type CommitScanOutcome,
  type CommitScanResult,
  DEFAULT_SCAN_LIMITS,
  EMPTY_COUNTS,
  NOT_SCANNED_REASONS,
  type NotScannedReason,
  type ScanLimits,
  type SecretScanFinding,
  notScanned,
} from './results';
export { scanLine } from './scan-line';
