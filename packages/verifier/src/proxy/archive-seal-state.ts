// SPDX-License-Identifier: Apache-2.0

/**
 * Per-organization newest observed archive seal state.
 *
 * Kept separate from `archive-seal.ts` so `policy-cache.ts` can eagerly feed
 * every refreshed bundle without creating a runtime circular dependency back to
 * `archive-seal.ts`.
 */

import type {
  ArchiveSealConfig,
  ResolvedPolicyConfig,
} from './policy-evaluator-types';

const newestByOrg = new Map<string, ArchiveSealConfig>();

/**
 * The seal state's outer shape. Each key is checked by its type when a
 * record is sealed (`planRecipients`), so a key that fails, or one of a type
 * this Verifier doesn't know, is a seal failure rather than doubt about the
 * organization's state.
 */
export function isSealConfig(value: unknown): value is ArchiveSealConfig {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.mode === 'off' || v.mode === 'sealed') &&
    Number.isSafeInteger(v.keySetVersion) &&
    (v.keySetVersion as number) >= 0 &&
    Array.isArray(v.recipients) &&
    v.recipients.every((r) => typeof r === 'object' && r !== null)
  );
}

/** Keep and return the newest state seen for the organization. */
export function newestSealForOrg(
  orgId: string,
  config: ArchiveSealConfig,
): ArchiveSealConfig {
  const seen = newestByOrg.get(orgId);
  if (seen && seen.keySetVersion > config.keySetVersion) return seen;
  newestByOrg.set(orgId, config);
  return config;
}

export function getSeenSealForOrg(
  orgId: string,
): ArchiveSealConfig | undefined {
  return newestByOrg.get(orgId);
}

/** Eagerly record a bundle's seal state in `newestByOrg` if valid. */
export function observeSealState(
  config:
    | Pick<ResolvedPolicyConfig, 'organizationId' | 'archiveSeal'>
    | null
    | undefined,
): void {
  if (!process.env.MANAGEMENT_URL) return;
  if (!config?.organizationId || !isSealConfig(config.archiveSeal)) return;
  newestSealForOrg(config.organizationId, config.archiveSeal);
}

export function clearNewestSealByOrg(): void {
  newestByOrg.clear();
}
