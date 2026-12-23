// SPDX-License-Identifier: Apache-2.0

import {
  GUARD_INSPECTION_MAX_REQUEST_BYTES,
  HOSTED_GUARD_POLICY_MAX_REQUEST_BYTES,
  type HostedGuardPolicyRequest,
  type HostedGuardPolicyVerdict,
  VERDICT_NONCE_HEADER,
  decodeGuardInspectionBody,
  hostedGuardPayloadWithinLimit,
  isHostedGuardPolicyRequest,
  isHostedGuardRule,
  isVerdictNonce,
  readHostedGuardPolicyBody,
  sha256Hex,
} from '@spellguard/ctls';
import type { Context } from 'hono';
import { verifyHostedGuardPolicyToken } from '../auth/management-jwt';
import { getCurrentAgentPolicies } from '../management/policy-cache';
import { mapResponseLevel, resolveResponseLevel } from './effect-handlers';
import { handleGuardInspection } from './guard-inspection';
import { nameOnlyToolBindings } from './mcp-evaluate';
import { getRecentToolCalls, recordToolCall } from './message-buffer';
import { evaluatePolicies, filterByScope } from './policy-evaluator';
import type { ResolvedPolicyConfig } from './policy-evaluator-types';
import { verdictVerifierId } from './verdict-signing';

async function evaluate(
  request: HostedGuardPolicyRequest,
  policies: ResolvedPolicyConfig,
): Promise<Omit<HostedGuardPolicyVerdict, 'requestHash'> | null> {
  const { direction, agentId, organizationId, tool, correlationId } = request;
  if (policies.agentStatus !== 'active' && policies.agentStatus !== 'flagged') {
    return { decision: 'block', rule: 'agent_status' };
  }

  const discovery = direction === 'discovery';
  const leg = direction === 'inbound' ? 'inbound' : 'outbound';
  const bindings = discovery
    ? nameOnlyToolBindings(policies.outbound)
    : filterByScope(policies[leg], 'tools');
  const content =
    direction === 'outbound'
      ? JSON.stringify(request.arguments)
      : direction === 'inbound'
        ? request.result.content[0].text
        : '';

  const historyKey = JSON.stringify(['hosted-guard', organizationId, agentId]);
  const checks = await evaluatePolicies(
    bindings.map((binding) => ({
      ...binding,
      failBehavior: 'block',
      // Hosted Guard can only enforce a redact rule by withholding the payload.
      effect: binding.effect === 'redact' ? 'block' : binding.effect,
    })),
    content,
    {
      agentId,
      direction: leg,
      toolName: tool,
      toolParams: direction === 'outbound' ? request.arguments : undefined,
      requireExternalDecision: true,
      identity: policies.identityContext,
      correlationId,
      recentMessages: discovery ? undefined : getRecentToolCalls(historyKey),
    },
  );

  if (
    checks.some((check) =>
      check.detections.some((detection) =>
        ['engine-error', 'engine-missing', 'external-error'].includes(
          detection.type,
        ),
      ),
    )
  ) {
    return null;
  }

  const level = resolveResponseLevel(
    checks.map((check) => check.responseLevel),
  );
  const decision = level === 'redact' ? 'block' : mapResponseLevel(level);
  const rule =
    decision !== 'allow'
      ? checks.find((check) => check.responseLevel === level)?.policyId
      : undefined;

  if (!discovery && decision !== 'block' && bindings.length > 0) {
    // Recent tool activity is transient evaluator state for sequence policies.
    recordToolCall(historyKey, tool, content);
  }
  return { decision, ...(isHostedGuardRule(rule) ? { rule } : {}) };
}

/** The body's bytes, at most `maxBytes`; throws past it. */
async function readBodyBytes(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!body) throw new Error('Missing hosted Guard policy body');
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes)
        throw new Error('Hosted Guard policy body too large');
      chunks.push(chunk.value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** A Guard inspection body: an envelope line that names a `protocol`. */
function isFramed(bytes: Uint8Array): boolean {
  const decoded = decodeGuardInspectionBody(bytes);
  return decoded.ok || decoded.reason !== 'not_framed';
}

/** The gateway writes the authoritative decision event using the signed result. */
export async function handleHostedGuardPolicy(c: Context): Promise<Response> {
  const nonce = c.req.header(VERDICT_NONCE_HEADER);
  const authorization = c.req.header('Authorization');
  if (
    !nonce ||
    !isVerdictNonce(nonce) ||
    !authorization?.startsWith('Bearer ') ||
    authorization.length > 2048
  ) {
    return c.json({ error: 'Invalid hosted Guard authorization' }, 401);
  }

  const authorizedRequestHash = await verifyHostedGuardPolicyToken(
    authorization.slice(7),
    { verifierId: verdictVerifierId(), nonce },
  );
  if (!authorizedRequestHash) {
    return c.json({ error: 'Invalid hosted Guard authorization' }, 401);
  }

  let bytes: Uint8Array;
  try {
    bytes = await readBodyBytes(
      c.req.raw.body,
      GUARD_INSPECTION_MAX_REQUEST_BYTES,
    );
  } catch {
    return c.json({ error: 'Invalid hosted Guard policy body' }, 400);
  }

  const requestHash = sha256Hex(bytes);
  if (requestHash !== authorizedRequestHash) {
    return c.json({ error: 'Invalid hosted Guard authorization' }, 401);
  }

  // Remote MCP Guard frames its body with a `protocol` envelope line; the
  // pilot sends one JSON document, read exactly as before.
  if (isFramed(bytes)) return handleGuardInspection(c, bytes, requestHash);

  let text: string;
  try {
    if (bytes.byteLength > HOSTED_GUARD_POLICY_MAX_REQUEST_BYTES) {
      throw new Error('Hosted Guard policy body too large');
    }
    text = await readHostedGuardPolicyBody(
      new Response(bytes).body,
      HOSTED_GUARD_POLICY_MAX_REQUEST_BYTES,
    );
  } catch {
    return c.json({ error: 'Invalid hosted Guard policy body' }, 400);
  }

  let request: unknown;
  try {
    request = JSON.parse(text);
    if (
      !isHostedGuardPolicyRequest(request) ||
      !hostedGuardPayloadWithinLimit(request)
    ) {
      return c.json({ error: 'Invalid hosted Guard policy request' }, 400);
    }
  } catch {
    return c.json({ error: 'Invalid hosted Guard policy request' }, 400);
  }

  // UUID lookup prevents a recently reassigned slug from selecting a new agent.
  const policies = await getCurrentAgentPolicies(
    request.agentId,
    c.req.raw.signal,
  ).catch(() => null);
  if (
    policies?.organizationId !== request.organizationId ||
    !Array.isArray(policies.inbound) ||
    !Array.isArray(policies.outbound)
  ) {
    return c.json({ error: 'policy_callback_unavailable', requestHash }, 503);
  }

  const verdict = await evaluate(request, policies).catch(() => null);
  if (!verdict || c.req.raw.signal.aborted) {
    return c.json({ error: 'evaluation_unavailable', requestHash }, 503);
  }

  // Never send policy detection strings, redactions, or content previews.
  return c.json({
    ...verdict,
    requestHash,
  } satisfies HostedGuardPolicyVerdict);
}
