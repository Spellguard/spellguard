// SPDX-License-Identifier: Apache-2.0

/**
 * Policy Cache
 *
 * Fetches and caches resolved policies from the Management Server.
 * Verifier calls this before routing messages to get the agent's configured policies.
 *
 * A background poller periodically re-fetches policies for all cached agents,
 * so midstream policy changes on the management server are picked up within
 * the poll interval (default 30s) rather than waiting for the 5-minute TTL.
 */

import { observeSealState } from '../proxy/archive-seal-state';
import type { ResolvedPolicyConfig } from '../proxy/policy-evaluator-types';
import { getLocalAgentPolicies } from './local-policies';
import { signRequest } from './request-signer';

interface CacheEntry {
  config: ResolvedPolicyConfig;
  fetchedAt: number;
  version: string;
  /** Combined key for change detection (includes visibility state). */
  changeKey: string;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_POLL_INTERVAL_MS = 30_000; // 30 seconds
/** Pause before the one retry of a policy fetch that failed (#1613). */
const FETCH_RETRY_DELAY_MS = 250;

const cache = new Map<string, CacheEntry>();

let pollTimer: ReturnType<typeof setInterval> | null = null;
let polling = false;

// ── Internal helpers ─────────────────────────────────────────────────

/** Build a change-detection key that covers both policy and visibility state.
 *  The management server already bakes visibility into the combined version hash,
 *  so the version alone is sufficient for change detection. */
function buildChangeKey(config: ResolvedPolicyConfig): string {
  return config.version;
}

function getPollIntervalMs(): number {
  const env = process.env.POLICY_CHECK_INTERVAL_MS;
  if (env) {
    const n = Number(env);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return DEFAULT_POLL_INTERVAL_MS;
}

/**
 * What management says about an agent's policies. `getAgentPolicies` folds
 * the last two into one null, which a router reads as "block, and let the
 * sender try again". Recipient scoping (#2323) has to tell them apart: an
 * agent management does not know is not found for good, while management
 * failing to answer, or refusing to, is a transient fail-closed block.
 */
export type AgentPolicyLookup =
  | { status: 'found'; config: ResolvedPolicyConfig }
  | { status: 'not_found' }
  | { status: 'unavailable' };

async function fetchPolicyLookup(
  agentId: string,
  signal?: AbortSignal,
): Promise<AgentPolicyLookup> {
  const managementUrl = process.env.MANAGEMENT_URL?.replace(/\/v1\/?$/, '');
  const verifierId = process.env.VERIFIER_ID || 'verifier-local-dev';

  if (!managementUrl) {
    return { status: 'unavailable' };
  }

  // GET request — sign with empty body
  const url = `${managementUrl}/v1/internal/agents/${encodeURIComponent(agentId)}/policies`;
  const headers = await signRequest('GET', url, '');

  const response = await fetch(url, {
    headers,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(5000)])
      : AbortSignal.timeout(5000),
    ...(signal ? { redirect: 'manual' } : {}),
  });

  // A 5xx is management failing, not answering: throw it, as a network error
  // or a timeout already throws, so `getAgentPolicies` can retry it. A 4xx is
  // management's answer: 404 is an agent it does not know, any other is a
  // refusal of this Verifier's request.
  if (response.status >= 500) {
    throw new Error(`management answered ${response.status}`);
  }
  if (!response.ok) {
    console.warn(
      `[PolicyCache] Failed to fetch policies for ${agentId}: ${response.status}`,
    );
    return response.status === 404
      ? { status: 'not_found' }
      : { status: 'unavailable' };
  }

  return {
    status: 'found',
    config: (await response.json()) as ResolvedPolicyConfig,
  };
}

async function fetchPolicies(
  agentId: string,
  signal?: AbortSignal,
): Promise<ResolvedPolicyConfig | null> {
  const lookup = await fetchPolicyLookup(agentId, signal);
  return lookup.status === 'found' ? lookup.config : null;
}

/** Hosted Guard checks current management policy without caching or local fallback. */
export function getCurrentAgentPolicies(
  agentId: string,
  signal: AbortSignal,
): Promise<ResolvedPolicyConfig | null> {
  return fetchPolicies(agentId, signal);
}

/**
 * `fetchPolicies`, tried once more when it fails rather than answers: a
 * timeout, a network error or a 5xx. The routers block a delivery whose
 * recipient's policies they can't get, so one momentary management failure
 * used to cost a delivery (#1613). A second failure is thrown to the caller.
 */
async function fetchPoliciesRetryingOnce(
  agentId: string,
): Promise<AgentPolicyLookup> {
  try {
    return await fetchPolicyLookup(agentId);
  } catch (error) {
    console.warn(
      `[PolicyCache] Policy fetch for ${agentId} failed (${error}); retrying once`,
    );
    await new Promise((resolve) => setTimeout(resolve, FETCH_RETRY_DELAY_MS));
    return fetchPolicyLookup(agentId);
  }
}

function cachePolicyConfig(
  agentId: string,
  config: ResolvedPolicyConfig,
  changeKey = buildChangeKey(config),
): void {
  cache.set(agentId, {
    config,
    fetchedAt: Date.now(),
    version: config.version,
    changeKey,
  });
  observeSealState(config);
}

async function pollAllAgents(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const agentIds = [...cache.keys()];
    for (const agentId of agentIds) {
      try {
        const config = await fetchPolicies(agentId);
        if (!config) continue;

        const newKey = buildChangeKey(config);
        const existing = cache.get(agentId);
        if (existing && existing.changeKey !== newKey) {
          console.log(
            `[PolicyCache] Policy version changed for ${agentId}: ${existing.version} → ${config.version}`,
          );
        }

        cachePolicyConfig(agentId, config, newKey);
      } catch {
        // Fail-open: silently keep stale cache for this agent
      }
    }
  } finally {
    polling = false;
  }
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Start the background policy poller.
 * Called lazily on the first successful fetch. Safe to call multiple times.
 */
export function startPolicyPoller(): void {
  if (pollTimer) return;
  const intervalMs = getPollIntervalMs();
  pollTimer = setInterval(pollAllAgents, intervalMs);
  // Don't keep the process alive just for the poller
  if (typeof pollTimer === 'object' && 'unref' in pollTimer) {
    pollTimer.unref();
  }
}

/**
 * Stop the background policy poller.
 */
export function stopPolicyPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

/**
 * Get resolved policies for an agent from the management server.
 *
 * Returns cached result if within TTL. Returns null when management does not
 * know the agent, refuses the request, or still can't be reached after one
 * retry; the routers treat null as "policy data unavailable" and block
 * (fail-closed). `lookupAgentPolicies` tells those apart.
 */
export async function getAgentPolicies(
  agentId: string,
): Promise<ResolvedPolicyConfig | null> {
  const lookup = await lookupAgentPolicies(agentId);
  return lookup.status === 'found' ? lookup.config : null;
}

/**
 * `getAgentPolicies`, saying why there are none: management does not know
 * the agent (`not_found`), or refused or failed to answer (`unavailable`).
 */
export async function lookupAgentPolicies(
  agentId: string,
): Promise<AgentPolicyLookup> {
  // Management is authoritative when configured. Local bindings are the
  // OSS fallback used only when MANAGEMENT_URL isn't set.
  if (!process.env.MANAGEMENT_URL) {
    const local = getLocalAgentPolicies(agentId);
    return local ? { status: 'found', config: local } : { status: 'not_found' };
  }

  // Check cache
  const cached = cache.get(agentId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { status: 'found', config: cached.config };
  }

  try {
    const lookup = await fetchPoliciesRetryingOnce(agentId);
    if (lookup.status !== 'found') return lookup;
    const { config } = lookup;

    // Log version transition on TTL-expired re-fetches
    const newKey = buildChangeKey(config);
    if (cached && cached.changeKey !== newKey) {
      console.log(
        `[PolicyCache] Policy version changed for ${agentId}: ${cached.version} → ${config.version}`,
      );
    }

    cachePolicyConfig(agentId, config, newKey);

    // Ensure the background poller is running
    startPolicyPoller();

    return lookup;
  } catch (error) {
    console.warn(
      `[PolicyCache] Could not reach management server for ${agentId}: ${error}`,
    );
    return { status: 'unavailable' };
  }
}

export interface AgentAuditBinding {
  agentSlug: string;
  agentBindingToken: string;
  /**
   * The agent's organization as the policy response named it. A hint for the
   * capsule's `operator` (audit-capsule.ts), never audit attribution:
   * Management attributes rows from the signed binding, and a customer's audit
   * checker compares the two.
   */
  organizationId?: string;
}

function auditBindingFromConfig(
  config: ResolvedPolicyConfig | null,
  expectedAgentId: string,
): AgentAuditBinding | null {
  if (
    !config?.agentBindingToken ||
    !config.agentSlug ||
    config.agentSlug !== expectedAgentId
  ) {
    return null;
  }
  return {
    agentSlug: config.agentSlug,
    agentBindingToken: config.agentBindingToken,
    ...(config.organizationId ? { organizationId: config.organizationId } : {}),
  };
}

/**
 * Force an authenticated policy refresh and return its server-issued audit
 * binding. This deliberately does not inspect JWT claims on the Verifier.
 */
export async function refreshAgentAuditBinding(
  agentId: string,
): Promise<AgentAuditBinding | null> {
  if (!process.env.MANAGEMENT_URL) return null;
  try {
    const config = await fetchPolicies(agentId);
    const binding = auditBindingFromConfig(config, agentId);
    if (!config || !binding) return null;
    cachePolicyConfig(agentId, config);
    startPolicyPoller();
    return binding;
  } catch {
    return null;
  }
}

/**
 * Return only a binding learned from an authenticated Management policy
 * response. The slug locates the cached response; only the signed compact token
 * is echoed for attribution.
 */
export function getAgentAuditBinding(
  agentId: string,
): AgentAuditBinding | null {
  const direct = cache.get(agentId)?.config;
  const directBinding = auditBindingFromConfig(direct ?? null, agentId);
  if (directBinding) return directBinding;
  for (const entry of cache.values()) {
    const binding = auditBindingFromConfig(entry.config, agentId);
    if (binding) return binding;
  }
  return null;
}

/**
 * How old the last bundle may be when a synchronous leg reads its seal state
 * (internal design notes, "Recipients and seal state"): the
 * 10-minute grace the sealed intervals already allow a Verifier to learn the
 * mode. The poller refreshes every 30 seconds and a leg refetches after the
 * 5-minute TTL, so only refreshes that kept failing leave a bundle older than
 * this. It is then no longer current policy data, and reads as unknown.
 */
export const CACHED_SEAL_STATE_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * The last policies Management sent for an agent, or null when none were
 * ever fetched or the last is older than CACHED_SEAL_STATE_MAX_AGE_MS. For a
 * synchronous decision that must not wait on Management (the archive seal
 * state of a commitment made mid-request); every caller that can wait uses
 * `getAgentPolicies`. Null makes that seal state unknown, which changes only
 * the audit row (an unverifiable commitment, scrubbed checks), never whether
 * traffic passes.
 */
export function getCachedPolicyConfig(
  agentId: string,
): ResolvedPolicyConfig | null {
  const entry = cache.get(agentId);
  if (!entry || Date.now() - entry.fetchedAt > CACHED_SEAL_STATE_MAX_AGE_MS) {
    return null;
  }
  return entry.config;
}

/**
 * Invalidate cached policies for an agent.
 */
export function invalidateAgentPolicies(agentId: string): void {
  cache.delete(agentId);
}

/**
 * Clear all cached policies and stop the background poller.
 */
export function clearPolicyCache(): void {
  cache.clear();
  stopPolicyPoller();
}
