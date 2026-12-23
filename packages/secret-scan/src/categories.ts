// SPDX-License-Identifier: Apache-2.0

/**
 * The secret categories: one table for the Verifier's `secrets` policy type
 * and the plugins' push scan (internal design notes, section 1).
 *
 * The Verifier builds its map from every row, in this order, and runs the
 * categories a policy names (all of them when it names none). The push scan
 * runs the rows marked `pushScan`. Changing a pushed row's expression changes
 * the push scan's pattern set, so `SECRET_SCAN_PATTERN_SET` in
 * `pattern-set.ts` must get a new version and digest with it; a unit test
 * fails until it does.
 *
 * Every expression tests one line and is not global, so `test()` keeps no
 * state between calls.
 */

export type SecretCategoryId =
  | 'aws'
  | 'github'
  | 'openai'
  | 'anthropic'
  | 'stripe'
  | 'privateKey'
  | 'jwt'
  | 'slack'
  | 'discord'
  | 'genericApiKey'
  | 'genericSecret';

export interface SecretCategory {
  readonly id: SecretCategoryId;
  /** What the category matches, in words a person reads in a block message. */
  readonly label: string;
  readonly pattern: RegExp;
  /** The confidence the Verifier gives a detection in this category. */
  readonly confidence: number;
  /** Whether the push scan runs this category. */
  readonly pushScan: boolean;
}

export const SECRET_CATEGORIES: readonly SecretCategory[] = Object.freeze([
  {
    id: 'aws',
    label: 'an AWS access key ID',
    pattern: /\b(AKIA[0-9A-Z]{16})\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'github',
    label: 'a GitHub token',
    pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'openai',
    label: 'an OpenAI API key',
    pattern: /\bsk-[A-Za-z0-9]{48,}\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'anthropic',
    label: 'an Anthropic API key',
    pattern: /\bsk-ant-[A-Za-z0-9-]{32,}\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'stripe',
    label: 'a Stripe live secret or restricted key',
    pattern: /\b(sk_live_|rk_live_)[A-Za-z0-9]{24,}\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'privateKey',
    label: 'a private key header',
    pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'jwt',
    label: 'a JSON Web Token',
    pattern: /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'slack',
    label: 'a Slack token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'discord',
    label: 'a Discord bot token',
    pattern: /\b[MN][A-Za-z0-9_-]{23}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}\b/,
    confidence: 0.95,
    pushScan: true,
  },
  {
    id: 'genericApiKey',
    label: 'an API key, secret or token assignment',
    pattern:
      /\b(api[_-]?key|apikey|secret|token)["\s:=]+["']?[A-Za-z0-9_\-]{20,}["']?/i,
    confidence: 0.8,
    pushScan: false,
  },
  {
    id: 'genericSecret',
    label: 'a password assignment',
    pattern: /\b(password|passwd|pwd)\s*[:=]\s*["']?[^\s"']{8,}["']?/i,
    confidence: 0.8,
    pushScan: false,
  },
] satisfies SecretCategory[]);

/** Every category id, in table order. */
export const SECRET_CATEGORY_IDS: readonly SecretCategoryId[] = Object.freeze(
  SECRET_CATEGORIES.map((category) => category.id),
);

/** The categories the push scan runs, in table order. */
export const PUSH_SCAN_CATEGORIES: readonly SecretCategory[] = Object.freeze(
  SECRET_CATEGORIES.filter((category) => category.pushScan),
);

/** The rule ids a push scan report may name. */
export const PUSH_SCAN_RULE_IDS: readonly SecretCategoryId[] = Object.freeze(
  PUSH_SCAN_CATEGORIES.map((category) => category.id),
);

export function isPushScanRuleId(value: string): value is SecretCategoryId {
  return (PUSH_SCAN_RULE_IDS as readonly string[]).includes(value);
}

/** The category with this id, or undefined. */
export function secretCategory(id: string): SecretCategory | undefined {
  return SECRET_CATEGORIES.find((category) => category.id === id);
}
