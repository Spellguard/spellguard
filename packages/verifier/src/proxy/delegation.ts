// SPDX-License-Identifier: Apache-2.0

/**
 * Verifier-side transitive delegation engine (#2811, #2812, #2813).
 *
 * Implements the three-layer hybrid model:
 *  1. Verifier-signed `DelegationToken` (RFC 7519 `sub` + RFC 8693 `act` chain
 *     + monotonically attenuating `constraints`) backed by a Verifier-side
 *     `(correlationId, agentId)` cache so stripping the token on an active
 *     correlation cannot bypass enforcement.
 *  2. Single-org transitive policy union (`Policies(B) ∪ Policies(Ancestors)`)
 *     across bilateral messages, unilateral A2A, tool/MCP checks, and LLM
 *     gateway calls.
 *  3. Cross-org hybrid enforcement:
 *     - Schema-independent content & boundary policies evaluated by the
 *       shared/neutral Verifier with strict zero-leakage opaque denials to the
 *       downstream org (`Blocked by upstream delegation policy`) and full
 *       detail logged strictly to the upstream org's audit trail.
 *     - Standardized protocol-native flags (`maxHopsRemaining`,
 *       `allowExternalReDelegation`, `allowUnattestedTargets`,
 *       `dataClassification`) and Phase-3 action-mapped flags (`readOnly`,
 *       `requireHumanApproval`, `maxLlmSpendUsd`, `maxTransactionUsd`,
 *       `maxApiSpendUsd`) with fail-closed semantics.
 */

import {
  type AuditCommitment,
  DEFAULT_DELEGATION_TTL_MS,
  type DataClassification,
  type DelegationActor,
  type DelegationConstraints,
  type DelegationPayload,
  type PolicyDelegationMode,
  attenuateDelegationConstraints,
  encodeDelegationToken,
  getPolicyDelegationMode,
  isDataClassification,
  normalizeDelegationConstraints,
  verifyDelegationToken,
} from '@spellguard/amp';
import { getSessionPublicKey, signWithSessionKey } from '@spellguard/ctls';
import { verify as verifyEd25519 } from '@spellguard/ctls/crypto';
import { getAgentPolicies } from '../management/policy-cache';
import { markUnverifiable } from './archive-seal';
import { selectModelTrafficBindings } from './model-traffic-selection';
import {
  type PolicyCheckResult,
  evaluatePolicies,
  evaluateToolCallPolicies,
  filterByScope,
} from './policy-evaluator';
import type {
  ResolvedPolicyBinding,
  ResolvedPolicyConfig,
} from './policy-evaluator-types';

/**
 * Single generic denial surfaced to a downstream organization whenever an
 * upstream organization's policy or constraint blocks an action (#2812).
 * Never exposes the upstream org's policy name, regex, keywords, or allowlist.
 */
export const OPAQUE_UPSTREAM_DENY_MESSAGE =
  'Blocked by upstream delegation policy';

const DENY_EFFECTS = new Set(['block', 'quarantine', 'rate_limit']);

/** Builtin slugs that are actor-local (per-agent throttling, not flow invariants). */
const ACTOR_LOCAL_BUILTIN_SLUGS = new Set(['rate-limit']);

/** Builtin slugs safe & meaningful to evaluate across organization boundaries. */
const CROSS_ORG_PORTABLE_BUILTIN_SLUGS = new Set([
  'pii-detection',
  'prompt-injection',
  'max-length',
  'blocked-patterns',
  'same-org-only',
  'internal-only',
  'block-unilateral',
  'delegation-constraints',
]);

/**
 * Optional trusted peer Verifier public keys (`kid -> 64-hex Ed25519 pubkey`)
 * for cross-Verifier delegation token validation.
 */
const trustedPeerKeys = new Map<string, string>();

export function registerTrustedDelegationKey(
  kid: string,
  publicKeyHex: string,
): void {
  trustedPeerKeys.set(kid, publicKeyHex);
}

export function clearTrustedDelegationKeys(): void {
  trustedPeerKeys.clear();
}

function lookupVerificationPublicKey(kid: string): string | null {
  const localKey = getSessionPublicKey();
  if (localKey && kid === localKey) return localKey;
  return trustedPeerKeys.get(kid) ?? null;
}

// ────────────────────────────────────────────────────────────────────
// Verifier-side `(correlationId, agentId)` active delegation cache
// ────────────────────────────────────────────────────────────────────

const MAX_CACHE_ENTRIES = 10_000;
const activeDelegationCache = new Map<string, DelegationPayload>();

function delegationCacheKey(correlationId: string, agentId: string): string {
  return `${correlationId}\0${agentId}`;
}

export interface DelegationSpendEntry {
  llm: number;
  transaction: number;
  api: number;
  expiresAt: number;
}

export interface DelegationStateSnapshot {
  v: 1;
  cache: Array<{ key: string; payload: DelegationPayload }>;
  spend: Array<{ key: string; entry: DelegationSpendEntry }>;
}

/**
 * Optional durable persistence hook (wired by `VerifierState` DO on Cloudflare
 * Workers, #2842) so active delegation context and spend balances survive DO
 * eviction and worker redeploys without requiring a new DO class migration.
 */
export interface DelegationStatePersistenceHook {
  onCachePut?: (key: string, payload: DelegationPayload) => void;
  onCacheDelete?: (key: string) => void;
  onSpendPut?: (key: string, entry: DelegationSpendEntry) => void;
  onSpendDelete?: (key: string) => void;
}

let persistenceHook: DelegationStatePersistenceHook | null = null;

export function setDelegationStatePersistenceHook(
  hook: DelegationStatePersistenceHook | null,
): void {
  persistenceHook = hook;
}

function evictExpiredCache(nowMs: number): void {
  if (activeDelegationCache.size <= MAX_CACHE_ENTRIES) return;
  for (const [k, v] of activeDelegationCache) {
    if (nowMs >= v.exp) {
      activeDelegationCache.delete(k);
      persistenceHook?.onCacheDelete?.(k);
    }
  }
  // If still above cap after removing expired entries, drop oldest entries.
  while (activeDelegationCache.size > MAX_CACHE_ENTRIES) {
    const first = activeDelegationCache.keys().next();
    if (first.done) break;
    activeDelegationCache.delete(first.value);
    persistenceHook?.onCacheDelete?.(first.value);
  }
}

/**
 * Record an active delegation delivered to `recipientAgentId` under
 * `correlationId`. If `recipientAgentId` later strips `_spellguardDelegation`
 * from an outbound call on the same `correlationId`, the Verifier still
 * enforces this cached context (#2811).
 */
export function recordDelegationForRecipient(
  correlationId: string,
  recipientAgentId: string,
  payload: DelegationPayload,
): void {
  const now = Date.now();
  evictExpiredCache(now);
  const key = delegationCacheKey(correlationId, recipientAgentId);
  const existing = activeDelegationCache.get(key);
  const next =
    existing && now < existing.exp
      ? mergeDelegationPayloads(existing, payload)
      : payload;
  activeDelegationCache.set(key, next);
  persistenceHook?.onCachePut?.(key, next);
}

export function getCachedDelegation(
  correlationId: string,
  agentId: string,
  nowMs: number = Date.now(),
): DelegationPayload | null {
  const key = delegationCacheKey(correlationId, agentId);
  const entry = activeDelegationCache.get(key);
  if (!entry) return null;
  if (nowMs >= entry.exp) {
    activeDelegationCache.delete(key);
    persistenceHook?.onCacheDelete?.(key);
    return null;
  }
  return entry;
}

// ────────────────────────────────────────────────────────────────────
// Per-correlation spend ledger (Phase 3: LLM, transaction, API USD)
// ────────────────────────────────────────────────────────────────────

export type DelegationSpendKind = 'llm' | 'transaction' | 'api';

const spendLedger = new Map<string, DelegationSpendEntry>();

/**
 * Stable Verifier-generated ledger key for a delegation chain. Uses `rootJti`
 * (or `jti` on legacy tokens) so two independent delegations or tenants that
 * happen to reuse a caller-chosen `correlationId` never share spend state.
 */
export function delegationSpendKey(
  delegation: Pick<DelegationPayload, 'rootJti' | 'jti'>,
): string {
  return delegation.rootJti ?? delegation.jti;
}

export function recordDelegationSpend(
  ledgerKey: string,
  kind: DelegationSpendKind,
  amountUsd: number,
  ttlMs: number = DEFAULT_DELEGATION_TTL_MS,
): number {
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    return getDelegationSpend(ledgerKey, kind);
  }
  const now = Date.now();
  let entry = spendLedger.get(ledgerKey);
  if (!entry || now >= entry.expiresAt) {
    entry = { llm: 0, transaction: 0, api: 0, expiresAt: now + ttlMs };
    spendLedger.set(ledgerKey, entry);
  }
  entry[kind] += amountUsd;
  entry.expiresAt = Math.max(entry.expiresAt, now + ttlMs);
  persistenceHook?.onSpendPut?.(ledgerKey, { ...entry });
  return entry[kind];
}

/**
 * Atomically check and reserve `amountUsd` against `capUsd` in a single
 * synchronous turn so concurrent tool or LLM requests cannot overspend a
 * delegation budget.
 */
export function tryReserveDelegationSpend(
  ledgerKey: string,
  kind: DelegationSpendKind,
  amountUsd: number,
  capUsd: number,
  ttlMs: number = DEFAULT_DELEGATION_TTL_MS,
): { ok: true; totalUsd: number } | { ok: false; spentUsd: number } {
  const spent = getDelegationSpend(ledgerKey, kind);
  const delta = Number.isFinite(amountUsd) && amountUsd > 0 ? amountUsd : 0;
  if (spent + delta > capUsd) {
    return { ok: false, spentUsd: spent };
  }
  const totalUsd =
    delta > 0 ? recordDelegationSpend(ledgerKey, kind, delta, ttlMs) : spent;
  return { ok: true, totalUsd };
}

/**
 * Reconcile a pre-flight reservation (`reservedUsd`) with authoritative
 * `actualUsd` once an upstream LLM call completes or fails.
 */
export function reconcileDelegationSpend(
  ledgerKey: string,
  kind: DelegationSpendKind,
  reservedUsd: number,
  actualUsd: number,
  ttlMs: number = DEFAULT_DELEGATION_TTL_MS,
): number {
  const safeReserved =
    Number.isFinite(reservedUsd) && reservedUsd > 0 ? reservedUsd : 0;
  const safeActual =
    Number.isFinite(actualUsd) && actualUsd > 0 ? actualUsd : 0;
  const now = Date.now();
  let entry = spendLedger.get(ledgerKey);
  if (!entry || now >= entry.expiresAt) {
    entry = { llm: 0, transaction: 0, api: 0, expiresAt: now + ttlMs };
    spendLedger.set(ledgerKey, entry);
  }
  entry[kind] = Math.max(0, entry[kind] - safeReserved + safeActual);
  entry.expiresAt = Math.max(entry.expiresAt, now + ttlMs);
  persistenceHook?.onSpendPut?.(ledgerKey, { ...entry });
  return entry[kind];
}

export function getDelegationSpend(
  ledgerKey: string,
  kind: DelegationSpendKind,
  nowMs: number = Date.now(),
): number {
  const entry = spendLedger.get(ledgerKey);
  if (!entry) return 0;
  if (nowMs >= entry.expiresAt) {
    spendLedger.delete(ledgerKey);
    persistenceHook?.onSpendDelete?.(ledgerKey);
    return 0;
  }
  return entry[kind];
}

/** Export all unexpired delegation cache and spend ledger entries (#2842). */
export function exportDelegationSnapshot(
  nowMs: number = Date.now(),
): DelegationStateSnapshot {
  const cache: DelegationStateSnapshot['cache'] = [];
  for (const [key, payload] of activeDelegationCache) {
    if (nowMs < payload.exp) cache.push({ key, payload });
  }
  const spend: DelegationStateSnapshot['spend'] = [];
  for (const [key, entry] of spendLedger) {
    if (nowMs < entry.expiresAt) spend.push({ key, entry: { ...entry } });
  }
  return { v: 1, cache, spend };
}

/** Restore unexpired delegation cache and spend ledger entries from durable storage (#2842). */
export function restoreDelegationSnapshot(
  snapshot: DelegationStateSnapshot | null | undefined,
  nowMs: number = Date.now(),
): { cacheRestored: number; spendRestored: number } {
  if (!snapshot || snapshot.v !== 1) {
    return { cacheRestored: 0, spendRestored: 0 };
  }
  let cacheRestored = 0;
  for (const item of snapshot.cache ?? []) {
    if (item?.key && item.payload && nowMs < item.payload.exp) {
      const existing = activeDelegationCache.get(item.key);
      activeDelegationCache.set(
        item.key,
        existing && nowMs < existing.exp
          ? mergeDelegationPayloads(existing, item.payload)
          : item.payload,
      );
      cacheRestored++;
    }
  }
  let spendRestored = 0;
  for (const item of snapshot.spend ?? []) {
    if (item?.key && item.entry && nowMs < item.entry.expiresAt) {
      const existing = spendLedger.get(item.key);
      if (existing && nowMs < existing.expiresAt) {
        spendLedger.set(item.key, {
          llm: Math.max(existing.llm, item.entry.llm),
          transaction: Math.max(existing.transaction, item.entry.transaction),
          api: Math.max(existing.api, item.entry.api),
          expiresAt: Math.max(existing.expiresAt, item.entry.expiresAt),
        });
      } else {
        spendLedger.set(item.key, { ...item.entry });
      }
      spendRestored++;
    }
  }
  return { cacheRestored, spendRestored };
}

/** Evict expired cache and spend ledger entries, returning deleted keys (#2842). */
export function evictExpiredDelegationState(
  nowMs: number = Date.now(),
  opts?: { notifyHook?: boolean },
): {
  expiredCacheKeys: string[];
  expiredSpendKeys: string[];
} {
  const notifyHook = opts?.notifyHook !== false;
  const expiredCacheKeys: string[] = [];
  for (const [key, payload] of activeDelegationCache) {
    if (nowMs >= payload.exp) {
      activeDelegationCache.delete(key);
      if (notifyHook) persistenceHook?.onCacheDelete?.(key);
      expiredCacheKeys.push(key);
    }
  }
  const expiredSpendKeys: string[] = [];
  for (const [key, entry] of spendLedger) {
    if (nowMs >= entry.expiresAt) {
      spendLedger.delete(key);
      if (notifyHook) persistenceHook?.onSpendDelete?.(key);
      expiredSpendKeys.push(key);
    }
  }
  return { expiredCacheKeys, expiredSpendKeys };
}

/** Test helper: reset all in-memory delegation caches & spend ledgers. */
export function clearDelegationState(): void {
  activeDelegationCache.clear();
  spendLedger.clear();
  trustedPeerKeys.clear();
  persistenceHook = null;
}

// ────────────────────────────────────────────────────────────────────
// Token verification & active-delegation resolution
// ────────────────────────────────────────────────────────────────────

function mergeActorChains(
  a: DelegationActor[],
  b: DelegationActor[],
): DelegationActor[] {
  const seen = new Set<string>();
  const out: DelegationActor[] = [];
  for (const actor of [...a, ...b]) {
    const key = `${actor.agentId}\0${actor.orgId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(actor);
  }
  return out;
}

function mergeDelegationPayloads(
  a: DelegationPayload,
  b: DelegationPayload,
): DelegationPayload {
  const rootJti = a.rootJti ?? b.rootJti ?? a.jti;
  const aud = b.aud ?? a.aud;
  return {
    v: 1,
    sub: a.sub,
    act: mergeActorChains(a.act, b.act),
    ...(aud ? { aud } : {}),
    rootJti,
    correlationId: a.correlationId,
    jti: b.jti,
    iat: Math.min(a.iat, b.iat),
    exp: Math.min(a.exp, b.exp),
    constraints: attenuateDelegationConstraints(a.constraints, b.constraints),
  };
}

/** Extract `_spellguardDelegation` from a decrypted payload object (if present). */
export function extractDelegationTokenFromPayload(
  payload: unknown,
): string | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return undefined;
  }
  const raw = (payload as Record<string, unknown>)._spellguardDelegation;
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

export type ResolveActiveDelegationResult =
  | { readonly ok: true; readonly delegation: DelegationPayload | null }
  | { readonly ok: false; readonly error: string };

/**
 * Resolve the active upstream delegation for `(actingAgentId, correlationId)`,
 * combining any explicit Verifier-signed token with the Verifier-side cache.
 *
 * Fails closed whenever an explicit token is malformed, expired, fails
 * Ed25519 signature verification, or mismatches the request's `correlationId`.
 */
export async function resolveActiveDelegation(params: {
  actingAgentId: string;
  actingOrgId?: string;
  correlationId?: string;
  explicitToken?: string;
  nowMs?: number;
}): Promise<ResolveActiveDelegationResult> {
  const nowMs = params.nowMs ?? Date.now();
  let verifiedPayload: DelegationPayload | null = null;

  if (params.explicitToken !== undefined) {
    const verified = await verifyDelegationToken(
      params.explicitToken,
      async (sig, msg, kid) => {
        const pubKey = lookupVerificationPublicKey(kid);
        if (!pubKey) return false;
        return verifyEd25519(
          new TextDecoder().decode(msg),
          Buffer.from(sig).toString('hex'),
          pubKey,
        );
      },
      nowMs,
    );
    if (!verified.ok) {
      return {
        ok: false,
        error: `Invalid delegation token: ${verified.error}`,
      };
    }
    if (
      params.correlationId &&
      verified.payload.correlationId !== params.correlationId
    ) {
      return {
        ok: false,
        error:
          'Invalid delegation token: correlationId does not match request context',
      };
    }
    // Recipient binding: a token minted for agent B cannot be replayed by
    // another authenticated agent or organization.
    if (verified.payload.aud) {
      if (verified.payload.aud.agentId !== params.actingAgentId) {
        return {
          ok: false,
          error:
            'Invalid delegation token: recipient does not match authenticated agent',
        };
      }
      if (
        verified.payload.aud.orgId &&
        params.actingOrgId &&
        verified.payload.aud.orgId !== params.actingOrgId
      ) {
        return {
          ok: false,
          error:
            'Invalid delegation token: recipient organization does not match authenticated agent',
        };
      }
    }
    verifiedPayload = verified.payload;
  }

  const effectiveCorrelationId =
    params.correlationId ?? verifiedPayload?.correlationId;
  const cached = effectiveCorrelationId
    ? getCachedDelegation(effectiveCorrelationId, params.actingAgentId, nowMs)
    : null;

  if (verifiedPayload && cached) {
    return {
      ok: true,
      delegation: mergeDelegationPayloads(cached, verifiedPayload),
    };
  }
  return { ok: true, delegation: verifiedPayload ?? cached };
}

// ────────────────────────────────────────────────────────────────────
// Extracting constraints from resolved policies & minting next-hop token
// ────────────────────────────────────────────────────────────────────

function readNonEmptyList(
  config: Record<string, unknown> | undefined,
  key: string,
): string[] {
  const raw = config?.[key];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

/**
 * Derive standardized `DelegationConstraints` from an agent's resolved
 * outbound policy bindings (`delegation-constraints`, plus boundary bans from
 * `block-unilateral` and `same-org-only` when they carry no allowlist).
 */
export function extractAgentDelegationConstraints(
  config: ResolvedPolicyConfig | null | undefined,
): DelegationConstraints {
  if (!config) return {};
  let constraints: DelegationConstraints = {};

  for (const binding of config.outbound) {
    if (binding.policyType !== 'builtin') continue;
    if (!DENY_EFFECTS.has(binding.effect)) continue;
    const scope = binding.scope ?? 'all';
    if (scope !== 'all' && scope !== 'messages') continue;

    if (binding.policySlug === 'delegation-constraints') {
      const cfg = binding.config ?? {};
      const parsed: DelegationConstraints = {
        ...(typeof cfg.maxHopsRemaining === 'number'
          ? { maxHopsRemaining: cfg.maxHopsRemaining }
          : {}),
        ...(typeof cfg.allowExternalReDelegation === 'boolean'
          ? { allowExternalReDelegation: cfg.allowExternalReDelegation }
          : {}),
        ...(typeof cfg.allowUnattestedTargets === 'boolean'
          ? { allowUnattestedTargets: cfg.allowUnattestedTargets }
          : {}),
        ...(isDataClassification(cfg.dataClassification)
          ? { dataClassification: cfg.dataClassification }
          : {}),
        ...(cfg.readOnly === true ? { readOnly: true } : {}),
        ...(cfg.requireHumanApproval === true
          ? { requireHumanApproval: true }
          : {}),
        ...(typeof cfg.maxLlmSpendUsd === 'number'
          ? { maxLlmSpendUsd: cfg.maxLlmSpendUsd }
          : {}),
        ...(typeof cfg.maxTransactionUsd === 'number'
          ? { maxTransactionUsd: cfg.maxTransactionUsd }
          : {}),
        ...(typeof cfg.maxApiSpendUsd === 'number'
          ? { maxApiSpendUsd: cfg.maxApiSpendUsd }
          : {}),
      };
      constraints = attenuateDelegationConstraints(constraints, parsed);
    } else if (binding.policySlug === 'block-unilateral') {
      if (readNonEmptyList(binding.config, 'allowedTargets').length === 0) {
        constraints = attenuateDelegationConstraints(constraints, {
          allowUnattestedTargets: false,
        });
      }
    } else if (
      binding.policySlug === 'same-org-only' ||
      binding.policySlug === 'internal-only'
    ) {
      if (readNonEmptyList(binding.config, 'allowedOrgIds').length === 0) {
        constraints = attenuateDelegationConstraints(constraints, {
          allowExternalReDelegation: false,
        });
      }
    }
  }

  return normalizeDelegationConstraints(constraints);
}

/**
 * Determine whether any ancestor in `delegation.act` belongs to a different
 * organization than `actingOrgId`.
 */
export function hasCrossOrgAncestor(
  delegation: DelegationPayload | null | undefined,
  actingOrgId: string | undefined,
): boolean {
  if (!delegation) return false;
  return delegation.act.some((a) =>
    Boolean(a.orgId && actingOrgId && a.orgId !== actingOrgId),
  );
}

export interface DelegationHopCheckResult {
  allowed: boolean;
  error?: string;
  /** Unredacted reason for upstream-org-only audit logging when `opaqueCrossOrg` is true. */
  detailedError?: string;
  opaqueCrossOrg?: boolean;
  reasonCode?: string;
}

/**
 * Build a synthetic `PolicyCheckResult` for a delegation constraint block so
 * audit logs, Traffic views, and Demo reports consistently display the blocking
 * policy without leaking cross-org internals when `message` is opaque.
 */
export function buildDelegationConstraintDenyCheck(
  reasonCode: string,
  message: string,
): PolicyCheckResult {
  return {
    policyId: 'delegation-constraints',
    policyName: 'delegation-constraints',
    policyLevel: 'system',
    decision: 'deny',
    responseLevel: 'block',
    detections: [{ type: reasonCode, confidence: 1, message }],
    obligations: [],
    durationMs: 0,
  };
}

/**
 * Build an opaque synthetic `PolicyCheckResult` for a cross-org upstream
 * policy denial on the downstream org's audit row so downstream operators see
 * a clear blocked check without leaking the upstream org's policy name or
 * detection details (#2812).
 */
export function buildOpaqueUpstreamPolicyDenyCheck(): PolicyCheckResult {
  return {
    policyId: 'upstream-delegation-policy',
    policyName: 'upstream-delegation-policy',
    policyLevel: 'system',
    decision: 'deny',
    responseLevel: 'block',
    detections: [
      {
        type: 'delegation-policy-denied',
        confidence: 1,
        message: OPAQUE_UPSTREAM_DENY_MESSAGE,
      },
    ],
    obligations: [],
    durationMs: 0,
  };
}

/**
 * Enforce protocol-native delegation constraints (`maxHopsRemaining`,
 * `allowUnattestedTargets`, `allowExternalReDelegation`, `dataClassification`)
 * before a delegated agent initiates an onward bilateral or unilateral hop.
 */
export function checkDelegationHopConstraints(params: {
  activeDelegation: DelegationPayload | null;
  actingOrgId?: string;
  recipientOrgId?: string;
  isUnattestedRecipient: boolean;
}): DelegationHopCheckResult {
  const {
    activeDelegation,
    actingOrgId,
    recipientOrgId,
    isUnattestedRecipient,
  } = params;
  if (!activeDelegation) return { allowed: true };

  const crossOrg = hasCrossOrgAncestor(activeDelegation, actingOrgId);
  const { constraints } = activeDelegation;

  if (
    constraints.maxHopsRemaining !== undefined &&
    constraints.maxHopsRemaining <= 0
  ) {
    const detailedError =
      'Blocked by delegation constraint: maximum delegation hops exceeded';
    return {
      allowed: false,
      opaqueCrossOrg: crossOrg,
      reasonCode: 'delegation-hop-limit',
      detailedError,
      error: crossOrg ? OPAQUE_UPSTREAM_DENY_MESSAGE : detailedError,
    };
  }

  if (constraints.allowUnattestedTargets === false && isUnattestedRecipient) {
    const detailedError =
      'Blocked by delegation constraint: unattested downstream targets are disallowed';
    return {
      allowed: false,
      opaqueCrossOrg: crossOrg,
      reasonCode: 'delegation-unattested-disallowed',
      detailedError,
      error: crossOrg ? OPAQUE_UPSTREAM_DENY_MESSAGE : detailedError,
    };
  }

  if (constraints.allowExternalReDelegation === false) {
    const crossesOrgBoundary =
      isUnattestedRecipient ||
      !actingOrgId ||
      !recipientOrgId ||
      recipientOrgId !== actingOrgId;
    if (crossesOrgBoundary) {
      const detailedError =
        'Blocked by delegation constraint: external re-delegation is disallowed';
      return {
        allowed: false,
        opaqueCrossOrg: crossOrg,
        reasonCode: 'delegation-external-redelegation-disallowed',
        detailedError,
        error: crossOrg ? OPAQUE_UPSTREAM_DENY_MESSAGE : detailedError,
      };
    }
  }

  return { allowed: true };
}

function deriveRootSubject(
  senderAgentId: string,
  senderPolicies: ResolvedPolicyConfig | null | undefined,
): string {
  const identity = senderPolicies?.identityContext?.[0];
  if (identity?.subject && identity.subject.trim().length > 0) {
    return identity.subject;
  }
  return senderAgentId;
}

/**
 * Construct and Ed25519-sign the next-hop `DelegationPayload` and compact
 * `sgdel1...` wire token for a bilateral forward (`senderAgentId -> recipient`).
 */
export async function mintNextHopDelegation(params: {
  parentDelegation: DelegationPayload | null;
  senderAgentId: string;
  senderPolicies: ResolvedPolicyConfig | null | undefined;
  recipientAgentId?: string;
  recipientOrgId?: string;
  correlationId: string;
  ttlMs?: number;
  nowMs?: number;
}): Promise<{ payload: DelegationPayload; token: string | null }> {
  const now = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? DEFAULT_DELEGATION_TTL_MS;
  const senderOrgId = params.senderPolicies?.organizationId;
  const senderConstraints = extractAgentDelegationConstraints(
    params.senderPolicies,
  );

  // Decrement parent's remaining hop budget when forwarding onward.
  let parentConstraints: DelegationConstraints | undefined;
  if (params.parentDelegation) {
    parentConstraints = { ...params.parentDelegation.constraints };
    if (parentConstraints.maxHopsRemaining !== undefined) {
      parentConstraints.maxHopsRemaining = Math.max(
        0,
        parentConstraints.maxHopsRemaining - 1,
      );
    }
  }

  const attenuated = attenuateDelegationConstraints(
    parentConstraints,
    senderConstraints,
  );

  const actor: DelegationActor = {
    agentId: params.senderAgentId,
    ...(senderOrgId ? { orgId: senderOrgId } : {}),
  };
  const act = params.parentDelegation
    ? [...params.parentDelegation.act, actor]
    : [actor];
  const sub =
    params.parentDelegation?.sub ??
    deriveRootSubject(params.senderAgentId, params.senderPolicies);
  const exp = params.parentDelegation
    ? Math.min(params.parentDelegation.exp, now + ttlMs)
    : now + ttlMs;
  const jti = `del_${crypto.randomUUID()}`;
  const rootJti =
    params.parentDelegation?.rootJti ?? params.parentDelegation?.jti ?? jti;
  const aud: DelegationActor | undefined = params.recipientAgentId
    ? {
        agentId: params.recipientAgentId,
        ...(params.recipientOrgId ? { orgId: params.recipientOrgId } : {}),
      }
    : undefined;

  const payload: DelegationPayload = {
    v: 1,
    sub,
    act,
    ...(aud ? { aud } : {}),
    rootJti,
    correlationId: params.correlationId,
    jti,
    iat: now,
    exp: Math.max(exp, now + 1000),
    constraints: attenuated,
  };

  const kid = getSessionPublicKey();
  let token: string | null = null;
  if (kid) {
    token = await encodeDelegationToken(payload, kid, async (msg) =>
      Buffer.from(await signWithSessionKey(msg), 'hex'),
    );
  }
  return { payload, token };
}

// ────────────────────────────────────────────────────────────────────
// Transitive ancestor policy evaluation (Single-Org + Cross-Org Hybrid)
// ────────────────────────────────────────────────────────────────────

/**
 * Resolve a binding's effective delegation mode: an explicit per-policy
 * override on custom policies (`dsl` / `external`) takes precedence over the
 * engine default in `POLICY_TYPE_REGISTRY`. External endpoint policies are
 * clamped to at most same-org so cross-org payloads are never forwarded to an
 * upstream org's webhook.
 */
function effectiveDelegationMode(
  binding: ResolvedPolicyBinding,
): PolicyDelegationMode {
  if (
    binding.delegationMode &&
    (binding.policyType === 'dsl' || binding.policyType === 'external')
  ) {
    if (
      binding.policyType === 'external' &&
      binding.delegationMode === 'flow-invariant-cross-org'
    ) {
      return 'flow-invariant-same-org';
    }
    return binding.delegationMode;
  }
  return getPolicyDelegationMode(binding.policyType);
}

/**
 * True when `binding` is a **Flow Invariant** (Transitive Constraint) that
 * travels across same-org delegations (`delegationMode !== 'actor-local'`).
 * Actor Capabilities (`action-allowlist`, `command-allowlist`, `agent-conduct`,
 * or a custom `dsl`/`external` policy explicitly set to `actor-local`) stay
 * local to the specialist executing the step.
 */
function isSameOrgFlowInvariantBinding(
  binding: ResolvedPolicyBinding,
): boolean {
  if (effectiveDelegationMode(binding) === 'actor-local') return false;
  if (
    binding.policyType === 'builtin' &&
    binding.policySlug !== undefined &&
    ACTOR_LOCAL_BUILTIN_SLUGS.has(binding.policySlug)
  ) {
    return false;
  }
  return true;
}

/**
 * True when `binding` is a schema-independent **Flow Invariant** (Transitive
 * Constraint) portable across organization boundaries
 * (`delegationMode === 'flow-invariant-cross-org'` or a portable content /
 * boundary builtin).
 */
function isCrossOrgPortableBinding(binding: ResolvedPolicyBinding): boolean {
  if (effectiveDelegationMode(binding) === 'flow-invariant-cross-org') {
    return true;
  }
  if (
    binding.policyType === 'builtin' &&
    binding.policySlug !== undefined &&
    CROSS_ORG_PORTABLE_BUILTIN_SLUGS.has(binding.policySlug)
  ) {
    return true;
  }
  return false;
}

export interface AncestorAuditRecord {
  ancestorAgentId: string;
  ancestorOrgId?: string;
  crossOrg: boolean;
  checks: PolicyCheckResult[];
}

export interface TransitiveEvaluationResult {
  denied: boolean;
  /** Error message safe to return to the acting agent (opaque for cross-org denies). */
  error?: string;
  /** True when a cross-org ancestor caused the block — caller must keep denial opaque. */
  opaqueCrossOrg: boolean;
  /** Enforcing ancestor agent id when an ancestor denied. */
  enforcingAncestorId?: string;
  /** Same-org ancestor checks (safe to include in acting agent's checks & redactions). */
  sameOrgChecks: PolicyCheckResult[];
  /** Per-ancestor detailed checks for audit logging in each ancestor's own org. */
  ancestorAuditRecords: AncestorAuditRecord[];
  /** Cross-org redaction checks (for applying redactions without leaking policy names). */
  crossOrgRedactChecks: PolicyCheckResult[];
}

/**
 * Evaluate transitive ancestor policies along `activeDelegation.act`:
 * - Same-org ancestors: full arbitrary policy union (`Policies(Ancestor)`).
 * - Cross-org ancestors: schema-independent content & boundary policies only,
 *   returning an opaque denial to the downstream org while preserving full
 *   audit checks strictly for the upstream org (#2811, #2812).
 */
export async function evaluateTransitiveAncestorPolicies(params: {
  activeDelegation: DelegationPayload | null;
  actingAgentId: string;
  actingOrgId?: string;
  leg: 'messages' | 'tools' | 'llm';
  direction: 'inbound' | 'outbound';
  content: string;
  recipientOrgId?: string;
  attestationLevel?: 'bilateral' | 'unilateral';
  recipientUrl?: string;
  toolName?: string;
  toolParams?: Record<string, unknown>;
  correlationId?: string;
}): Promise<TransitiveEvaluationResult> {
  const empty: TransitiveEvaluationResult = {
    denied: false,
    opaqueCrossOrg: false,
    sameOrgChecks: [],
    ancestorAuditRecords: [],
    crossOrgRedactChecks: [],
  };
  if (!params.activeDelegation) return empty;

  // Deduplicate ancestors excluding the currently acting agent.
  const uniqueAncestors: DelegationActor[] = [];
  const seen = new Set<string>([params.actingAgentId]);
  for (const actor of params.activeDelegation.act) {
    if (seen.has(actor.agentId)) continue;
    seen.add(actor.agentId);
    uniqueAncestors.push(actor);
  }
  if (uniqueAncestors.length === 0) return empty;

  const sameOrgChecks: PolicyCheckResult[] = [];
  const ancestorAuditRecords: AncestorAuditRecord[] = [];
  const crossOrgRedactChecks: PolicyCheckResult[] = [];

  for (const ancestor of uniqueAncestors) {
    const ancestorConfig = await getAgentPolicies(ancestor.agentId);
    const ancestorOrgId = ancestorConfig?.organizationId ?? ancestor.orgId;
    const isCrossOrg = Boolean(
      ancestorOrgId &&
        params.actingOrgId &&
        ancestorOrgId !== params.actingOrgId,
    );

    if (!ancestorConfig) {
      // Fail closed when management is configured and an ancestor's policies
      // cannot be fetched; standalone mode without MANAGEMENT_URL relies on
      // the signed protocol constraints already verified above.
      if (process.env.MANAGEMENT_URL) {
        return {
          denied: true,
          opaqueCrossOrg: isCrossOrg,
          enforcingAncestorId: ancestor.agentId,
          error: isCrossOrg
            ? OPAQUE_UPSTREAM_DENY_MESSAGE
            : `Blocked: ancestor policy data unavailable for ${ancestor.agentId} (fail-closed)`,
          sameOrgChecks,
          ancestorAuditRecords,
          crossOrgRedactChecks,
        };
      }
      continue;
    }

    const rawBindings =
      params.direction === 'outbound'
        ? ancestorConfig.outbound
        : ancestorConfig.inbound;
    const scopedBindings =
      params.leg === 'llm'
        ? selectModelTrafficBindings(
            ancestor.agentId,
            params.direction,
            ancestorConfig,
            'verified',
          )
        : params.leg === 'tools'
          ? filterByScope(rawBindings, 'tools')
          : filterByScope(rawBindings, 'messages');
    const applicable = isCrossOrg
      ? scopedBindings.filter(isCrossOrgPortableBinding)
      : scopedBindings.filter(isSameOrgFlowInvariantBinding);

    if (applicable.length === 0) continue;

    // For `same-org-only`, evaluate against the ancestor's own organization as
    // the origin so Org B cannot forward Org A's data to an unapproved Org C.
    const senderOrgForCheck =
      params.direction === 'outbound' ? ancestorOrgId : params.recipientOrgId;
    const recipientOrgForCheck =
      params.direction === 'outbound' ? params.recipientOrgId : ancestorOrgId;

    // Evaluate tool-call policies under the acting (delegated) agent's ID so
    // a descendant's attempted or blocked calls never pollute the ancestor's
    // own tool-call history.
    const checks =
      params.leg === 'tools' && params.toolName
        ? await evaluateToolCallPolicies(applicable, params.content, {
            agentId: params.actingAgentId,
            direction: params.direction,
            toolName: params.toolName,
            toolParams: params.toolParams,
            agentStatus: ancestorConfig.agentStatus,
            identity: ancestorConfig.identityContext,
            correlationId: params.correlationId,
          })
        : await evaluatePolicies(applicable, params.content, {
            agentId: ancestor.agentId,
            direction: params.direction,
            agentStatus: ancestorConfig.agentStatus,
            senderOrgId: senderOrgForCheck,
            recipientOrgId: recipientOrgForCheck,
            attestationLevel: params.attestationLevel,
            recipientUrl: params.recipientUrl,
            identity: ancestorConfig.identityContext,
            correlationId: params.correlationId,
          });

    if (checks.length === 0) continue;

    // Only emit an upstream `delegation-policy-check` audit row when the
    // upstream org's policy actually acted (deny, flag, redact, quarantine, or
    // rate_limit). Passing `allow` checks must not flood Org A's Traffic feed
    // with Org B's benign tool or message activity.
    const policyActed = checks.some(
      (c) => c.decision === 'deny' || c.responseLevel !== 'allow',
    );
    if (policyActed) {
      ancestorAuditRecords.push({
        ancestorAgentId: ancestor.agentId,
        ancestorOrgId,
        crossOrg: isCrossOrg,
        checks,
      });
    }

    if (isCrossOrg) {
      const deny = checks.find((c) => c.decision === 'deny');
      if (deny) {
        return {
          denied: true,
          opaqueCrossOrg: true,
          enforcingAncestorId: ancestor.agentId,
          error: OPAQUE_UPSTREAM_DENY_MESSAGE,
          sameOrgChecks,
          ancestorAuditRecords,
          crossOrgRedactChecks,
        };
      }
      for (const ch of checks) {
        if (ch.responseLevel === 'redact') {
          crossOrgRedactChecks.push(ch);
        }
      }
    } else {
      sameOrgChecks.push(...checks);
      const deny = checks.find((c) => c.decision === 'deny');
      if (deny) {
        return {
          denied: true,
          opaqueCrossOrg: false,
          enforcingAncestorId: ancestor.agentId,
          error: `Blocked by ancestor (${ancestor.agentId}) policy: ${deny.policyName}`,
          sameOrgChecks,
          ancestorAuditRecords,
          crossOrgRedactChecks,
        };
      }
    }
  }

  return {
    denied: false,
    opaqueCrossOrg: false,
    sameOrgChecks,
    ancestorAuditRecords,
    crossOrgRedactChecks,
  };
}

// ────────────────────────────────────────────────────────────────────
// Phase 3: Action-mapped constraints (readOnly, HITL, spend caps)
// ────────────────────────────────────────────────────────────────────

export interface ToolActionMetadata {
  /** Explicitly declared read-only (e.g. MCP `annotations.readOnlyHint === true`). */
  readOnly?: boolean;
  /** Explicitly mutating or destructive (e.g. MCP `annotations.destructiveHint === true`). */
  mutating?: boolean;
  /** Commercial/financial transaction amount in USD (e.g. purchase/refund/transfer). */
  transactionUsd?: number;
  /** True when the tool performs a financial transaction even if no amount was parsed. */
  isTransactional?: boolean;
  /** Paid third-party API/tool invocation cost in USD. */
  apiCostUsd?: number;
  /** True when the tool is a paid external API even if cost was omitted. */
  isPaidApi?: boolean;
  /** True when explicit human-in-the-loop sign-off was recorded for this call. */
  humanApproved?: boolean;
}

export interface ActionConstraintDecision {
  allowed: boolean;
  error?: string;
  /** Unredacted reason for upstream-org-only audit logging when `opaqueCrossOrg` is true. */
  detailedError?: string;
  opaqueCrossOrg?: boolean;
  reasonCode?: string;
  /** Spend amounts to record once the tool call is permitted. */
  spendToRecord?: {
    transactionUsd?: number;
    apiCostUsd?: number;
  };
}

/**
 * Build an ingestible, content-free AuditCommitment for cross-org ancestor
 * audit rows: `markUnverifiable(..., 'none')` assigns a non-empty random
 * 64-hex `hash` (accepted by Management log ingestion without exposing a
 * guessable raw payload hash), labels `metadata.seal` as
 * `{ archive: 'none', commitment: 'unverifiable' }`, and leaves
 * `archiveWriteOf(commitment)` unset so the reporter never attaches an
 * `archiveRef` pointing to the downstream org's content.
 */
export function buildCrossOrgAncestorAuditCommitment(
  base: AuditCommitment,
): AuditCommitment {
  const commitment: AuditCommitment = {
    messageId: base.messageId,
    hash: '',
    sender: base.sender,
    recipient: base.recipient,
    timestamp: base.timestamp,
    attestationLevel: base.attestationLevel,
    ...(base.correlationId ? { correlationId: base.correlationId } : {}),
  };
  markUnverifiable(commitment, 'none');
  return commitment;
}

/**
 * Strip raw content quotes and redaction spans from cross-org ancestor audit
 * checks so an upstream org sees which policy fired and its decision without
 * receiving raw downstream payload text.
 */
export function sanitizeCrossOrgAuditChecks(
  checks: PolicyCheckResult[],
): PolicyCheckResult[] {
  return checks.map((check) => ({
    ...check,
    detections: check.detections.map(({ message: _msg, ...rest }) => rest),
    redactionMetadata: undefined,
  }));
}

/**
 * Enforce Phase-3 action-mapped delegation constraints (`readOnly`,
 * `requireHumanApproval`, `maxTransactionUsd`, `maxApiSpendUsd`) on a tool
 * invocation input check. Fails closed on unclassified/unmetered tools whenever
 * an upstream delegation activates the corresponding cap (#2813).
 */
export function evaluateDelegationToolAction(params: {
  activeDelegation: DelegationPayload | null;
  actingOrgId?: string;
  toolName: string;
  toolMeta?: ToolActionMetadata;
  /**
   * True ONLY when `toolMeta.readOnly` / `toolMeta.humanApproved` came from
   * Verifier-authenticated proxy provenance (never caller-controlled body
   * fields authenticated only by the agent's own Bearer token, and never bare
   * tool-name matching) (#2844).
   */
  trustedMetadata?: boolean;
}): ActionConstraintDecision {
  const {
    activeDelegation,
    actingOrgId,
    toolName,
    toolMeta,
    trustedMetadata = false,
  } = params;
  if (!activeDelegation) return { allowed: true };

  const crossOrg = hasCrossOrgAncestor(activeDelegation, actingOrgId);
  const { constraints } = activeDelegation;
  const spendKey = delegationSpendKey(activeDelegation);
  // Only honor `readOnly: true` and `humanApproved: true` when backed by
  // Verifier-authenticated proxy provenance (never direct caller self-
  // attestation or unverified tool-name matching).
  const isExplicitReadOnly =
    trustedMetadata &&
    toolMeta?.readOnly === true &&
    toolMeta?.mutating !== true;
  const isHumanApproved = trustedMetadata && toolMeta?.humanApproved === true;

  if (constraints.readOnly === true && !isExplicitReadOnly) {
    const detailedError = `Blocked by delegation constraint: read-only mode forbids mutating or unclassified tool "${toolName}"`;
    return {
      allowed: false,
      opaqueCrossOrg: crossOrg,
      reasonCode: 'delegation-read-only',
      detailedError,
      error: crossOrg ? OPAQUE_UPSTREAM_DENY_MESSAGE : detailedError,
    };
  }

  const isTransactional =
    toolMeta?.isTransactional === true ||
    (typeof toolMeta?.transactionUsd === 'number' &&
      toolMeta.transactionUsd > 0);

  if (
    constraints.requireHumanApproval === true &&
    (!isExplicitReadOnly || isTransactional) &&
    !isHumanApproved
  ) {
    const detailedError = `Blocked by delegation constraint: human approval required for tool "${toolName}"`;
    return {
      allowed: false,
      opaqueCrossOrg: crossOrg,
      reasonCode: 'delegation-human-approval-required',
      detailedError,
      error: crossOrg ? OPAQUE_UPSTREAM_DENY_MESSAGE : detailedError,
    };
  }

  let transactionToRecord: number | undefined;
  if (constraints.maxTransactionUsd !== undefined && isTransactional) {
    const amount = toolMeta?.transactionUsd;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
      return {
        allowed: false,
        opaqueCrossOrg: crossOrg,
        reasonCode: 'delegation-transaction-unmetered',
        error: crossOrg
          ? OPAQUE_UPSTREAM_DENY_MESSAGE
          : `Blocked by delegation constraint: unmetered transactional tool "${toolName}" cannot satisfy maxTransactionUsd`,
      };
    }
    const spent = getDelegationSpend(spendKey, 'transaction');
    if (spent + amount > constraints.maxTransactionUsd) {
      return {
        allowed: false,
        opaqueCrossOrg: crossOrg,
        reasonCode: 'delegation-transaction-limit',
        error: crossOrg
          ? OPAQUE_UPSTREAM_DENY_MESSAGE
          : `Blocked by delegation constraint: transaction spend ($${(spent + amount).toFixed(2)}) exceeds maxTransactionUsd ($${constraints.maxTransactionUsd.toFixed(2)})`,
      };
    }
    transactionToRecord = amount;
  }

  const isPaidApi =
    toolMeta?.isPaidApi === true ||
    (typeof toolMeta?.apiCostUsd === 'number' && toolMeta.apiCostUsd > 0);
  let apiToRecord: number | undefined;
  if (constraints.maxApiSpendUsd !== undefined && isPaidApi) {
    const cost = toolMeta?.apiCostUsd;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) {
      return {
        allowed: false,
        opaqueCrossOrg: crossOrg,
        reasonCode: 'delegation-api-spend-unmetered',
        error: crossOrg
          ? OPAQUE_UPSTREAM_DENY_MESSAGE
          : `Blocked by delegation constraint: unmetered paid API tool "${toolName}" cannot satisfy maxApiSpendUsd`,
      };
    }
    const spent = getDelegationSpend(spendKey, 'api');
    if (spent + cost > constraints.maxApiSpendUsd) {
      return {
        allowed: false,
        opaqueCrossOrg: crossOrg,
        reasonCode: 'delegation-api-spend-limit',
        error: crossOrg
          ? OPAQUE_UPSTREAM_DENY_MESSAGE
          : `Blocked by delegation constraint: API spend ($${(spent + cost).toFixed(2)}) exceeds maxApiSpendUsd ($${constraints.maxApiSpendUsd.toFixed(2)})`,
      };
    }
    apiToRecord = cost;
  }

  return {
    allowed: true,
    ...(transactionToRecord !== undefined || apiToRecord !== undefined
      ? {
          spendToRecord: {
            ...(transactionToRecord !== undefined
              ? { transactionUsd: transactionToRecord }
              : {}),
            ...(apiToRecord !== undefined ? { apiCostUsd: apiToRecord } : {}),
          },
        }
      : {}),
  };
}

/**
 * Conservative USD-per-1M-token pricing table (high-water marks) for computing
 * a defensible pre-flight LLM spend upper bound before forwarding upstream
 * (#2844). Unrecognized models fall back to the conservative ceiling so a new
 * or expensive model can never silently under-reserve.
 */
interface ModelRatePerMillion {
  inputUsd: number;
  outputUsd: number;
}

const DEFAULT_CONSERVATIVE_MODEL_RATE: ModelRatePerMillion = {
  inputUsd: 15,
  outputUsd: 60,
};

function modelRateFor(model: string | undefined): ModelRatePerMillion {
  if (!model) return DEFAULT_CONSERVATIVE_MODEL_RATE;
  const m = model.toLowerCase();
  if (
    m.includes('gpt-4o-mini') ||
    m.includes('gpt-4.1-mini') ||
    m.includes('gpt-5-mini')
  ) {
    return { inputUsd: 0.6, outputUsd: 2.4 };
  }
  if (m.includes('gpt-4.1-nano') || m.includes('gpt-5-nano')) {
    return { inputUsd: 0.2, outputUsd: 0.8 };
  }
  if (m.includes('claude-') && m.includes('haiku')) {
    return { inputUsd: 1.0, outputUsd: 5.0 };
  }
  if (m.includes('gemini-') && m.includes('flash-lite')) {
    return { inputUsd: 0.15, outputUsd: 0.6 };
  }
  if (m.includes('gemini-') && m.includes('flash')) {
    return { inputUsd: 0.5, outputUsd: 3.0 };
  }
  if (m.includes('claude-') && m.includes('sonnet')) {
    return { inputUsd: 3.5, outputUsd: 18.0 };
  }
  if (m.includes('claude-') && m.includes('opus')) {
    return { inputUsd: 15.0, outputUsd: 75.0 };
  }
  if (m.includes('gpt-4o') || m.includes('gpt-4.1') || m.includes('gpt-5')) {
    return { inputUsd: 5.0, outputUsd: 20.0 };
  }
  if (m.includes('o1') || m.includes('o3') || m.includes('o4')) {
    return { inputUsd: 15.0, outputUsd: 60.0 };
  }
  if (m.includes('gemini-') && m.includes('pro')) {
    return { inputUsd: 2.5, outputUsd: 15.0 };
  }
  return DEFAULT_CONSERVATIVE_MODEL_RATE;
}

const DEFAULT_FALLBACK_MAX_OUTPUT_TOKENS = 4096;
const MIN_LLM_RESERVE_USD = 0.001;

/**
 * Compute a conservative pre-flight USD upper bound for an LLM request from
 * its model, prompt length (chars), and explicit `max_tokens` ceiling (#2844).
 */
export function estimateLlmMaxCostUsd(params: {
  model?: string;
  promptChars: number;
  maxOutputTokens?: number;
}): number {
  const rate = modelRateFor(params.model);
  const inputTokens = Math.max(
    1,
    Math.ceil(Math.max(0, params.promptChars) / 3),
  );
  const outputTokens =
    typeof params.maxOutputTokens === 'number' &&
    Number.isFinite(params.maxOutputTokens) &&
    params.maxOutputTokens > 0
      ? Math.min(params.maxOutputTokens, 128_000)
      : DEFAULT_FALLBACK_MAX_OUTPUT_TOKENS;
  const usd =
    (inputTokens * rate.inputUsd + outputTokens * rate.outputUsd) / 1_000_000;
  return Math.max(MIN_LLM_RESERVE_USD, Number(usd.toFixed(6)));
}

/**
 * Fallback cost estimate from reported token counts when a provider returns a
 * 200 completion with token usage but omits an authoritative dollar `cost`.
 */
export function estimateLlmActualCostUsd(params: {
  model?: string;
  inputTokens: number;
  outputTokens: number;
}): number {
  const rate = modelRateFor(params.model);
  const safeIn = Math.max(0, params.inputTokens);
  const safeOut = Math.max(0, params.outputTokens);
  const usd = (safeIn * rate.inputUsd + safeOut * rate.outputUsd) / 1_000_000;
  return Number(usd.toFixed(6));
}

/**
 * Default pre-flight reservation (USD) held against a delegation's
 * `maxLlmSpendUsd` cap when no model/prompt estimate was provided.
 */
const DEFAULT_LLM_RESERVE_USD = 0.01;

/**
 * Enforce and atomically reserve Phase-3 `maxLlmSpendUsd` before forwarding an
 * LLM gateway call under an active delegation (#2813, #2844). When
 * `estimatedUsd` is provided (from `estimateLlmMaxCostUsd`), the call is
 * refused before forwarding if `spent + estimatedUsd > cap` so a single
 * expensive call cannot blow past the cap.
 */
export function checkDelegationLlmSpend(params: {
  activeDelegation: DelegationPayload | null;
  actingOrgId?: string;
  estimatedUsd?: number;
}): DelegationHopCheckResult & { reservedUsd?: number; ledgerKey?: string } {
  const { activeDelegation, actingOrgId } = params;
  if (!activeDelegation) return { allowed: true };
  const cap = activeDelegation.constraints.maxLlmSpendUsd;
  if (cap === undefined) return { allowed: true };

  const ledgerKey = delegationSpendKey(activeDelegation);
  const spent = getDelegationSpend(ledgerKey, 'llm');
  const crossOrg = hasCrossOrgAncestor(activeDelegation, actingOrgId);
  if (spent >= cap) {
    return {
      allowed: false,
      opaqueCrossOrg: crossOrg,
      reasonCode: 'delegation-llm-spend-limit',
      error: crossOrg
        ? OPAQUE_UPSTREAM_DENY_MESSAGE
        : `Delegation LLM spend limit exceeded ($${spent.toFixed(4)} / $${cap.toFixed(4)})`,
    };
  }
  const hasExplicitEstimate =
    typeof params.estimatedUsd === 'number' &&
    Number.isFinite(params.estimatedUsd) &&
    params.estimatedUsd > 0;
  const desiredReserve = hasExplicitEstimate
    ? (params.estimatedUsd as number)
    : Math.min(DEFAULT_LLM_RESERVE_USD, Math.max(0, cap - spent));
  const reserved = tryReserveDelegationSpend(
    ledgerKey,
    'llm',
    desiredReserve,
    cap,
  );
  if (!reserved.ok) {
    return {
      allowed: false,
      opaqueCrossOrg: crossOrg,
      reasonCode: 'delegation-llm-spend-limit',
      error: crossOrg
        ? OPAQUE_UPSTREAM_DENY_MESSAGE
        : `Delegation LLM spend limit exceeded (estimated $${desiredReserve.toFixed(4)} + spent $${reserved.spentUsd.toFixed(4)} > $${cap.toFixed(4)})`,
    };
  }
  return { allowed: true, reservedUsd: desiredReserve, ledgerKey };
}

/**
 * Build audit log metadata documenting the delegation chain (RFC 7519 `sub`,
 * RFC 8693 `act`, and optional enforcing ancestor id) without leaking
 * cross-org policy internals.
 */
export function buildDelegationAuditMetadata(
  delegation: DelegationPayload | null | undefined,
  enforcingAncestorId?: string,
): Record<string, unknown> | undefined {
  if (!delegation) return undefined;
  return {
    delegation: {
      sub: delegation.sub,
      act: delegation.act,
      jti: delegation.jti,
      ...(enforcingAncestorId ? { enforcingAncestorId } : {}),
    },
  };
}

/**
 * Helper to validate/extract `DataClassification` for display or tests.
 */
export function getEffectiveDataClassification(
  delegation: DelegationPayload | null | undefined,
): DataClassification | undefined {
  return delegation?.constraints.dataClassification;
}
