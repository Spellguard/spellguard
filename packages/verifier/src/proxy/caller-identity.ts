// SPDX-License-Identifier: Apache-2.0

/**
 * The agent-secret check shared by every route that takes an agent secret
 * (the LLM gateway's four routes and `/v1/content/evaluate`).
 *
 * `X-Spellguard-Agent-Id` names an agent; `X-Spellguard-Agent-Secret` proves
 * the caller holds that agent's secret, checked against the control plane
 * (`verifyAgentIdentity`). The check reports whether the agent was
 * authenticated (`identity`), so a decision that must rest on an
 * authenticated record, such as the rule for model traffic, can tell.
 */

import type { Context } from 'hono';

import {
  type IdentityVerdict,
  noteMissingSecret,
  verifyAgentIdentity,
} from '../management/verify-agent-cache';
import type { AgentIdentity } from './model-traffic-selection';

/** LLM-gateway identity-binding mode. `off` when unmanaged (local/OSS). */
export type IdentityMode = 'off' | 'observe' | 'enforce';

/**
 * Resolve the identity-binding mode. Disabled (`off`) when `MANAGEMENT_URL` is
 * unset (ungoverned local/OSS, matching the policy/spend passthrough). Otherwise
 * the DEFAULT is `enforce` (reject anything but a valid pair) — a managed gateway
 * is secure-by-default. `SPELLGUARD_LLM_IDENTITY_MODE` can select `observe`
 * (verify + count, never reject) for the initial rollout of a NEW caller class,
 * or `off`; remove the override once the caller reliably sends a valid secret.
 */
export function resolveIdentityMode(): IdentityMode {
  if (!process.env.MANAGEMENT_URL) return 'off';
  const m = process.env.SPELLGUARD_LLM_IDENTITY_MODE;
  if (m === 'observe') return 'observe';
  if (m === 'off') return 'off';
  return 'enforce'; // secure-by-default
}

/**
 * Pure decision: given the mode + verdict, should the gateway reject and with
 * what status? Only `enforce` rejects; `unreachable` (management error /
 * rate-limited) is a DENY — identity binding FAILS CLOSED.
 */
export function identityDecision(
  mode: IdentityMode,
  verdict: IdentityVerdict,
): { reject: boolean; status: 401 | 403; reason: string } {
  const deny =
    verdict === 'missing'
      ? { status: 401 as const, reason: 'Missing X-Spellguard-Agent-Secret' }
      : verdict === 'invalid'
        ? {
            status: 403 as const,
            reason: 'Agent secret does not match X-Spellguard-Agent-Id',
          }
        : {
            status: 403 as const,
            reason: 'Agent identity could not be verified',
          };
  return { reject: mode === 'enforce' && verdict !== 'valid', ...deny };
}

/** What one agent-secret check found. */
export interface AgentSecretCheck {
  /** The rejection to answer with (enforce mode only), or null to proceed. */
  rejection: { status: 401 | 403; reason: string } | null;
  /**
   * `'verified'` only when the control plane confirmed the secret for this
   * agent id. In `observe` mode a caller with a wrong, missing or
   * unverifiable secret proceeds `'unverified'`; in `off` mode every caller
   * is `'unverified'`.
   */
  identity: AgentIdentity;
}

/**
 * Check the agent-secret binding (`X-Spellguard-Agent-Id` plus
 * `X-Spellguard-Agent-Secret`) for one request. Returns the rejection to
 * answer with when the caller fails it in enforce mode, and whether the agent
 * was authenticated. In observe mode it verifies + counts but never rejects
 * (safe rollout); `off` (unmanaged) skips. Shared by every route that takes
 * an agent secret, so the binding is checked one way; each route words its
 * own error body.
 */
export async function checkAgentSecret(
  c: Context,
  agentId: string,
  mode: IdentityMode,
  logTag: string,
): Promise<AgentSecretCheck> {
  if (mode === 'off') return { rejection: null, identity: 'unverified' };
  const secret = c.req.header('X-Spellguard-Agent-Secret');
  let verdict: IdentityVerdict;
  if (!secret) {
    noteMissingSecret();
    verdict = 'missing';
  } else {
    verdict = await verifyAgentIdentity(agentId, secret);
  }
  if (verdict !== 'valid') {
    console.warn(
      `[${logTag}] identity ${verdict} for agent ${agentId} (mode=${mode})`,
    );
  }
  const decision = identityDecision(mode, verdict);
  return {
    rejection: decision.reject
      ? { status: decision.status, reason: decision.reason }
      : null,
    identity: verdict === 'valid' ? 'verified' : 'unverified',
  };
}
