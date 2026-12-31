// SPDX-License-Identifier: Apache-2.0

/**
 * Unilateral Router - Routes messages to A2A-only agents (unilateral attestation).
 *
 * Provides unilateral attestation: the sending agent is Spellguard-attested,
 * but the receiving agent only supports standard A2A protocol.
 *
 * Both outbound requests and inbound responses are logged to the audit trail
 * with correlationId linking them together.
 */

// Import from @spellguard/ctls
import {
  type RegisteredAgent,
  getAgentByToken,
  getAllAgents,
  getSessionPublicKey,
} from '@spellguard/ctls';

import { decryptPayload } from '../crypto/encrypt';
import { beginDelivery, endDelivery } from '../recycle-guard';

// Import from @spellguard/amp
import {
  type A2ARequest,
  type A2AResponse,
  type AuditCommitment,
  type SecureMessage,
  type UnilateralSendRequest,
  type UnilateralSendResult,
  archiveMessage as archiveToBackend,
  generateUnilateralCommitment,
  getArchiveBackendName,
  getCommitmentBackendName,
  logCommitment as logToBackend,
} from '@spellguard/amp';

// Local imports
import { scopeRecipient } from '../discovery/recipient-scope';
import {
  resolveAgentCard,
  resolveAuthoritativeAgentEndpoint,
} from '../discovery/resolver';
import { getAgentPolicies } from '../management/policy-cache';
import {
  dispatchObligations,
  reportUnilateralEvent,
} from '../management/reporter';
import {
  a2aHost,
  externalMessageOutput,
  judgesOutputs,
  replyOutput,
} from '../session/agent-output';
import { ledgerMessage } from '../session/attachments';
import { isValidCorrelationId } from '../session/keys';
import { deniedLabel, recordParts } from '../session/recording';
import { type SessionServices, openAgentSession } from '../session/runtime';
import { normalizeAgentUrl } from '../url-normalize';
import {
  commitUnarchived,
  noteArchiveWrite,
  prepareArchive,
} from './archive-seal';
import {
  buildDelegationAuditMetadata,
  buildDelegationConstraintDenyCheck,
  checkDelegationHopConstraints,
  evaluateTransitiveAncestorPolicies,
  extractDelegationTokenFromPayload,
  mintNextHopDelegation,
  recordDelegationForRecipient,
  resolveActiveDelegation,
} from './delegation';
import {
  handleQuarantine,
  resolveResponseLevel,
  shouldQuarantineFromChecks,
} from './effect-handlers';
import {
  type InboundPolicy,
  type OutboundPolicy,
  createDefaultInboundPolicy,
  createDefaultOutboundPolicy,
  enforceInboundPolicy,
  enforceOutboundPolicy,
} from './policy';
import type { PolicyCheckResult } from './policy-evaluator';
import { evaluatePolicies, filterByScope } from './policy-evaluator';
import {
  applyRedaction,
  buildQuarantineReason,
  deriveResponseLevel,
} from './policy-helpers';
import { checkVisibility } from './visibility-checker';

/**
 * Generate a unique correlation ID for linking request/response.
 */
function generateCorrelationId(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);
  return `ext_${timestamp}_${random}`;
}

/**
 * Generate a unique message ID.
 */
function generateMessageId(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);
  return `msg_${timestamp}_${random}`;
}

/**
 * Verify the sender is authenticated and owns the channel token.
 */
function verifySender(
  senderId: string,
  senderChannelToken: string,
): { valid: true; agent: RegisteredAgent } | { valid: false; error: string } {
  const tokenOwner = getAgentByToken(senderChannelToken);
  if (!tokenOwner) {
    return { valid: false, error: 'Invalid or expired channel token' };
  }

  if (tokenOwner.agentId !== senderId) {
    return { valid: false, error: 'Sender does not match channel token owner' };
  }

  return { valid: true, agent: tokenOwner };
}

/**
 * Convert payload to A2A JSON-RPC format.
 */
function toA2ARequest(
  payload: unknown,
  method: 'tasks/send' | 'tasks/get',
): A2ARequest {
  // Generate a task ID
  const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`;

  // Convert payload to text
  let text: string;
  if (typeof payload === 'string') {
    text = payload;
  } else if (typeof payload === 'object' && payload !== null) {
    const obj = payload as Record<string, unknown>;
    // Try to extract text from common message formats
    if (typeof obj.text === 'string') {
      text = obj.text;
    } else if (typeof obj.prompt === 'string') {
      text = obj.prompt;
    } else if (typeof obj.message === 'string') {
      text = obj.message;
    } else {
      text = JSON.stringify(payload);
    }
  } else {
    text = String(payload);
  }

  return {
    jsonrpc: '2.0',
    id: taskId,
    method,
    params: {
      id: taskId,
      message: {
        role: 'user',
        parts: [{ type: 'text', text }],
      },
    },
  };
}

const IS_DEV_MODE =
  process.env.VERIFIER_MOCK_MODE === 'true' ||
  process.env.NODE_ENV !== 'production';

/**
 * Reject URLs targeting private/reserved IP ranges to prevent SSRF.
 * Checks the hostname against known private IPv4 ranges and metadata endpoints.
 * In dev/mock mode, private addresses are allowed (agents run locally).
 */
function validateOutboundUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`SSRF blocked: non-HTTP scheme '${parsed.protocol}'`);
  }
  const host = parsed.hostname;
  // Block cloud metadata endpoints (always, even in dev)
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    throw new Error('SSRF blocked: cloud metadata endpoint');
  }
  // In dev mode, allow private/reserved addresses for local agents
  if (IS_DEV_MODE) return;
  // Block private/reserved IPv4 ranges
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith('169.254.') ||
    host.startsWith('fd') ||
    host.startsWith('fc')
  ) {
    throw new Error('SSRF blocked: private/reserved address');
  }
}

/** Resolve the concrete HTTP POST destination for an A2A agent URL. */
function resolveA2AEndpoint(agentUrl: string): string {
  return agentUrl.endsWith('/') ? `${agentUrl}a2a` : `${agentUrl}/a2a`;
}

/**
 * Normalize an endpoint path to its base agent path (stripping standard
 * receive/discovery suffixes and trailing slashes) so a card's self-reported
 * URL can be verified against an authoritative registry/Management endpoint.
 */
function normalizeAuthoritativeBasePath(pathname: string): string {
  return pathname
    .replace(/\/\.well-known\/agent\.json$/i, '')
    .replace(/\/_spellguard\/receive\/?$/i, '')
    .replace(/\/a2a\/?$/i, '')
    .replace(/\/+$/, '');
}

/**
 * Verify that a discovered card URL belongs to the scoped agent's authoritative
 * endpoint (same scheme/host/port, and within any authoritative path prefix).
 */
function endpointMatchesAuthoritative(
  discoveredUrl: string,
  authoritativeUrl: string,
): boolean {
  let discovered: URL;
  let authoritative: URL;
  try {
    discovered = new URL(discoveredUrl);
    authoritative = new URL(authoritativeUrl);
  } catch {
    return false;
  }
  if (
    (discovered.protocol !== 'http:' && discovered.protocol !== 'https:') ||
    (authoritative.protocol !== 'http:' && authoritative.protocol !== 'https:')
  ) {
    return false;
  }
  if (discovered.origin !== authoritative.origin) {
    return false;
  }
  const authBasePath = normalizeAuthoritativeBasePath(authoritative.pathname);
  const discoveredPath = normalizeAuthoritativeBasePath(discovered.pathname);
  return discoveredPath === authBasePath;
}

/**
 * Send a request to an A2A agent's endpoint.
 *
 * Redirects are rejected (`redirect: 'manual'`) so an allowlisted unilateral
 * target cannot redirect the POST and its body to an unapproved host (#2782).
 */
async function sendToA2AAgent(
  agentUrl: string,
  request: A2ARequest,
  extraHeaders?: Record<string, string>,
): Promise<{
  success: boolean;
  response?: A2AResponse;
  error?: string;
  httpStatus?: number;
}> {
  const a2aEndpoint = resolveA2AEndpoint(agentUrl);

  try {
    validateOutboundUrl(a2aEndpoint);
    const response = await fetch(a2aEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(request),
      redirect: 'manual',
    });

    const httpStatus = response.status;

    if (httpStatus >= 300 && httpStatus < 400) {
      return {
        success: false,
        error: `Redirect blocked on unilateral A2A delivery (${httpStatus})`,
        httpStatus,
      };
    }

    if (!response.ok) {
      // Discard body without logging or echoing so upstream error content
      // cannot leak outside outbound policy checks or sealed archives (#2782).
      await response.body?.cancel().catch(() => {});
      console.warn(`[UnilateralRouter] A2A agent returned HTTP ${httpStatus}`);
      return {
        success: false,
        error: `A2A agent returned HTTP ${httpStatus}`,
        httpStatus,
      };
    }

    const a2aResponse = (await response.json()) as A2AResponse;
    return {
      success: true,
      response: a2aResponse,
      httpStatus,
    };
  } catch (error) {
    return {
      success: false,
      error: `Failed to reach A2A agent: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Log commitment to the configured backend.
 */
async function logCommitment(
  commitment: AuditCommitment,
): Promise<string | null> {
  try {
    return await logToBackend(commitment);
  } catch (error) {
    console.error(
      `[UnilateralRouter] Failed to log to ${getCommitmentBackendName()}: ${error}`,
    );
    return null;
  }
}

/**
 * Archive message to the configured backend.
 */
async function archiveMessage(
  message: SecureMessage,
  commitment: AuditCommitment,
  options?: { encryptedEnvelope?: string },
): Promise<string | null> {
  try {
    const write = archiveToBackend(message, commitment, options);
    // A raw object (no envelope) is stored under another key, which no
    // archive ref names.
    if (options?.encryptedEnvelope) noteArchiveWrite(commitment, write);
    return await write;
  } catch (error) {
    console.error(
      `[UnilateralRouter] Failed to archive to ${getArchiveBackendName()}: ${error}`,
    );
    return null;
  }
}

/**
 * Create a SecureMessage for unilateral interactions.
 */
function createSecureMessage(
  sender: string,
  recipient: string,
  payload: string,
): SecureMessage {
  return {
    id: generateMessageId(),
    sender,
    recipient,
    encryptedPayload: payload, // For unilateral, we store the serialized payload
    timestamp: Date.now(),
  };
}

/**
 * Route a message to an A2A-only agent (unilateral attestation).
 *
 * Flow:
 * 1. Verify sender authentication
 * 2. Fetch external agent card via A2A discovery
 * 3. Enforce outbound policy
 * 4. Generate correlation ID
 * 5. Create and log outbound commitment
 * 6. Convert payload to A2A JSON-RPC format
 * 7. POST to external agent's /a2a endpoint
 * 8. If response received, enforce inbound policy and log commitment
 * 9. If unreachable, log outbound with reachable=false
 * 10. Return result with commitment IDs
 */

/**
 * Extract the originator's `_spellguardCorrelationId` from a decrypted
 * unilateral payload, falling back to the supplied default. Exposed for
 * unit testing the cross-org session-graph linkage; see
 * `tests/correlation-id-cross-org.test.ts`.
 *
 * Returns the stamp when:
 *  - payload is a non-array plain object, AND
 *  - `_spellguardCorrelationId` is a non-empty string
 *
 * Otherwise returns `fallback` (typically a freshly minted correlation id).
 */
export function extractStampedCorrelationId(
  payload: unknown,
  fallback: string,
): string {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return fallback;
  }
  const stamp = (payload as Record<string, unknown>)._spellguardCorrelationId;
  if (typeof stamp === 'string' && stamp.length > 0) return stamp;
  return fallback;
}

export async function routeUnilateral(
  request: UnilateralSendRequest,
  senderChannelToken: string,
  options?: {
    outboundPolicy?: OutboundPolicy;
    inboundPolicy?: InboundPolicy;
    /** The sender's session store and decision model, for agent-conduct. */
    sessionServices?: SessionServices;
  },
): Promise<UnilateralSendResult> {
  // In-flight accounting so the proactive self-recycle never exits mid-delivery.
  beginDelivery();
  try {
    return await routeUnilateralImpl(request, senderChannelToken, options);
  } finally {
    endDelivery();
  }
}

async function routeUnilateralImpl(
  request: UnilateralSendRequest,
  senderChannelToken: string,
  options?: {
    outboundPolicy?: OutboundPolicy;
    inboundPolicy?: InboundPolicy;
    sessionServices?: SessionServices;
  },
): Promise<UnilateralSendResult> {
  // Default to a fresh id; overridden post-decryption if the client stamped
  // `_spellguardCorrelationId` on the inbound payload (see Step 4 below).
  let correlationId = generateCorrelationId();
  const warnings: string[] = [];

  // Step 1: Verify sender authentication
  const senderResult = verifySender(request.sender, senderChannelToken);
  if (!senderResult.valid) {
    return {
      success: false,
      correlationId,
      error: senderResult.error,
      commitments: { outbound: {} },
    };
  }

  // Step 1b: A target given as a name rather than a URL is scoped to the
  // sender's organization like a bilateral recipient (#2323): a bare name is
  // an agent in the sender's organization, `org/agent` one in `org`.
  let target = request.a2aAgentUrl;
  let scopedAgentId: string | null = null;
  if (!/^https?:\/\//.test(target)) {
    const scope = await scopeRecipient(target, request.sender);
    if (!scope.ok) {
      return {
        success: false,
        correlationId,
        error: scope.error,
        commitments: { outbound: {} },
      };
    }
    target = scope.agentId;
    scopedAgentId = scope.agentId;
  }

  // Step 2: Fetch A2A agent card via A2A discovery
  const agentCard = await resolveAgentCard(target);
  if (!agentCard) {
    // Even failed discovery attempts should be logged
    console.log(`[UnilateralRouter] Could not discover A2A agent: ${target}`);
  }

  const a2aAgentUrl = agentCard?.url || target;

  // Step 2b: Visibility check — block before running any policy engines
  // Resolve the A2A URL to a registered agent ID for policy cache lookup.
  // The policy cache is keyed by management agent_id (e.g., "agent-a"), not the
  // agent card display name. Match via agentCardUrl in the CTLS registry.
  const cardUrl = agentCard?.url || a2aAgentUrl;
  const cardUrlNorm = normalizeAgentUrl(cardUrl);
  const cardUrlWithWellKnown = normalizeAgentUrl(
    `${cardUrl}/.well-known/agent.json`,
  );
  const registeredRecipient = getAllAgents().find((a) => {
    const regNorm = normalizeAgentUrl(a.agentCardUrl);
    return regNorm === cardUrlWithWellKnown || regNorm === cardUrlNorm;
  });
  // If a named agent resolved via scopeRecipient, verify the discovered
  // destination against authoritative endpoint data (local CTLS registry or
  // Management DB) and fail closed on any mismatch or missing authority. This
  // prevents a stale/compromised card's self-reported `url` from reusing one
  // agent's tenant and inbound policies for a different endpoint, even across
  // Verifier restarts or expired local registrations (#2782).
  if (scopedAgentId) {
    const authoritativeEndpoint =
      await resolveAuthoritativeAgentEndpoint(scopedAgentId);
    const registryMismatch =
      registeredRecipient !== undefined &&
      registeredRecipient.agentId !== scopedAgentId;
    const authoritativeMismatch =
      !authoritativeEndpoint ||
      !endpointMatchesAuthoritative(a2aAgentUrl, authoritativeEndpoint);

    if (registryMismatch || authoritativeMismatch) {
      const mismatchMsg = createSecureMessage(
        request.sender,
        a2aAgentUrl,
        JSON.stringify(request.payload),
      );
      const mismatchCommitment = generateUnilateralCommitment(
        mismatchMsg,
        'outbound',
        correlationId,
        a2aAgentUrl,
        false,
      );
      await commitUnarchived({
        commitment: mismatchCommitment,
        content: mismatchMsg.encryptedPayload,
        parties: [{ agentId: request.sender }],
      });
      reportUnilateralEvent(
        mismatchCommitment,
        'outbound',
        request.sender,
        'block',
        [],
        'visibility-denied',
      );
      return {
        success: false,
        correlationId,
        error:
          'Blocked: recipient identity mismatch between named agent and discovered endpoint',
        commitments: { outbound: {} },
      };
    }
  }

  const recipientAgentId =
    scopedAgentId ?? registeredRecipient?.agentId ?? null;

  // If the recipient is a managed agent, enforce visibility (fail-closed when
  // management is configured; standalone mode without MANAGEMENT_URL runs
  // with local policies only).
  const recipientConfig = recipientAgentId
    ? await getAgentPolicies(recipientAgentId)
    : null;

  if (recipientAgentId && !recipientConfig && process.env.MANAGEMENT_URL) {
    // Fail-closed: managed agent but can't fetch policies (management server unreachable)
    console.log(
      `[UnilateralRouter] Policy data unavailable for managed recipient ${recipientAgentId} — blocking (fail-closed)`,
    );

    const outboundMessage = createSecureMessage(
      request.sender,
      a2aAgentUrl,
      JSON.stringify(request.payload),
    );
    const outboundCommitment = generateUnilateralCommitment(
      outboundMessage,
      'outbound',
      correlationId,
      a2aAgentUrl,
      false,
    );
    // Not archived, so for a sealed organization the plain hash goes:
    // keyed, or unverifiable (internal design notes).
    await commitUnarchived({
      commitment: outboundCommitment,
      content: outboundMessage.encryptedPayload,
      parties: [{ agentId: request.sender }],
    });

    reportUnilateralEvent(
      outboundCommitment,
      'outbound',
      request.sender,
      'block',
      [],
      'visibility-denied',
    );

    return {
      success: false,
      correlationId,
      error: 'Blocked: recipient policy data unavailable (fail-closed)',
      commitments: { outbound: {} },
    };
  }

  if (recipientConfig?.visibility) {
    // Fail-closed: if sender config is unavailable, block entirely
    const senderConfig = await getAgentPolicies(request.sender);
    if (!senderConfig) {
      console.log(
        `[UnilateralRouter] Visibility check failed (no sender config) for ${request.sender} — blocking (fail-closed)`,
      );

      const outboundMessage = createSecureMessage(
        request.sender,
        a2aAgentUrl,
        JSON.stringify(request.payload),
      );
      const outboundCommitment = generateUnilateralCommitment(
        outboundMessage,
        'outbound',
        correlationId,
        a2aAgentUrl,
        false,
      );
      // Not archived, so for a sealed organization the plain hash goes:
      // keyed, or unverifiable (internal design notes).
      await commitUnarchived({
        commitment: outboundCommitment,
        content: outboundMessage.encryptedPayload,
        parties: [{ agentId: request.sender, policies: senderConfig }],
      });

      reportUnilateralEvent(
        outboundCommitment,
        'outbound',
        request.sender,
        'block',
        [],
        'visibility-denied',
      );

      return {
        success: false,
        correlationId,
        error:
          'Blocked: unable to verify sender identity for visibility check (fail-closed)',
        commitments: { outbound: {} },
      };
    }

    const senderContext = {
      agentId: request.sender,
      organizationId: senderConfig.organizationId ?? '',
      groupIds: senderConfig.visibility?.groups?.map((g) => g.id) ?? [],
    };

    const visResult = checkVisibility(
      senderContext,
      recipientConfig.visibility,
    );
    if (!visResult.allowed) {
      console.log(
        `[UnilateralRouter] Visibility denied message to ${a2aAgentUrl}: ${visResult.reason}`,
      );

      const outboundMessage = createSecureMessage(
        request.sender,
        a2aAgentUrl,
        JSON.stringify(request.payload),
      );
      const outboundCommitment = generateUnilateralCommitment(
        outboundMessage,
        'outbound',
        correlationId,
        a2aAgentUrl,
        false,
      );
      // Not archived, so for a sealed organization the plain hash goes:
      // keyed, or unverifiable (internal design notes).
      await commitUnarchived({
        commitment: outboundCommitment,
        content: outboundMessage.encryptedPayload,
        parties: [{ agentId: request.sender, policies: senderConfig }],
      });

      reportUnilateralEvent(
        outboundCommitment,
        'outbound',
        request.sender,
        'block',
        [],
        'visibility-denied',
      );

      return {
        success: false,
        correlationId,
        error: 'Message delivery blocked by visibility rules',
        commitments: { outbound: {} },
      };
    }
  }

  // Step 3: Enforce outbound policy
  const outboundPolicy =
    options?.outboundPolicy || createDefaultOutboundPolicy();
  const outboundCheck = enforceOutboundPolicy(
    a2aAgentUrl,
    request.payload,
    outboundPolicy,
  );

  if (!outboundCheck.allowed) {
    return {
      success: false,
      correlationId,
      error: outboundCheck.reason || 'Outbound policy violation',
      commitments: { outbound: {} },
      warnings: outboundCheck.detections,
    };
  }

  // Step 4: Decrypt payload
  let decryptedPayload: unknown;
  try {
    if (typeof request.payload === 'string') {
      const decryptedJson = decryptPayload(request.payload);
      decryptedPayload = JSON.parse(decryptedJson);
    } else {
      decryptedPayload = request.payload;
    }
  } catch (error) {
    console.error(`[UnilateralRouter] Failed to decrypt payload: ${error}`);
    decryptedPayload = request.payload;
  }

  // Override correlationId with the client-stamped value if present, so
  // multi-hop conversations that dip through external A2A agents stay
  // linked under one audit_logs.correlation_id.  Mirrors the bilateral
  // pattern in router.ts (read `_spellguardCorrelationId` from the
  // decrypted payload; take precedence over the freshly-generated default).
  correlationId = extractStampedCorrelationId(decryptedPayload, correlationId);

  const outboundPayloadStr = JSON.stringify(decryptedPayload);

  // Step 5: Run management-configured outbound policy checks BEFORE sending
  const outboundPolicyChecks: PolicyCheckResult[] = [];
  const senderPolicies = await getAgentPolicies(request.sender);
  // The organizations a delivered exchange belongs to: the local sender's,
  // and a managed recipient's when the A2A URL is one of ours. A sealed one
  // gets v4 or nothing, whichever side it is on.
  const unilateralParties = () => [
    { agentId: request.sender, policies: senderPolicies },
    ...(recipientAgentId
      ? [{ agentId: recipientAgentId, policies: recipientConfig }]
      : []),
  ];
  if (!senderPolicies && process.env.MANAGEMENT_URL) {
    // MANAGEMENT_URL set but fetch returned null → server unreachable, fail
    // closed. (When MANAGEMENT_URL is unset, policy enforcement is disabled
    // and we fall through to the no-checks path below.)
    console.log(
      `[UnilateralRouter] Policy data unavailable for sender ${request.sender} — blocking (fail-closed)`,
    );

    const outboundMessage = createSecureMessage(
      request.sender,
      a2aAgentUrl,
      outboundPayloadStr,
    );
    const outboundCommitment = generateUnilateralCommitment(
      outboundMessage,
      'outbound',
      correlationId,
      a2aAgentUrl,
      false,
    );
    // Not archived, so for a sealed organization the plain hash goes:
    // keyed, or unverifiable (internal design notes).
    await commitUnarchived({
      commitment: outboundCommitment,
      content: outboundMessage.encryptedPayload,
      parties: [{ agentId: request.sender, policies: senderPolicies }],
    });

    reportUnilateralEvent(
      outboundCommitment,
      'outbound',
      request.sender,
      'block',
      [],
    );

    return {
      success: false,
      correlationId,
      error: 'Blocked: sender policy data unavailable (fail-closed)',
      commitments: { outbound: {} },
    };
  }

  // The send is the sender's own output (internal design notes
  // §3). Its session opens only for a conversation the sender stamped with a
  // valid id; the fresh fallback id selects none, so a policy with nothing
  // to judge against fails on its failBehavior.
  const sessionServices = options?.sessionServices ?? {};
  const stamped = isValidCorrelationId(
    (decryptedPayload as { _spellguardCorrelationId?: unknown } | null)
      ?._spellguardCorrelationId,
  )
    ? correlationId
    : undefined;
  // A managed recipient that is sealed (or unknown) seals the sender's
  // session too, as on the bilateral path.
  const senderSession = senderPolicies
    ? await openAgentSession(
        sessionServices,
        request.sender,
        stamped,
        senderPolicies,
        recipientAgentId ? [recipientConfig] : [],
      )
    : undefined;
  const a2aEndpoint = resolveA2AEndpoint(a2aAgentUrl);
  if (senderPolicies) {
    const bindings = filterByScope(senderPolicies.outbound, 'messages');
    const output = judgesOutputs(bindings)
      ? externalMessageOutput(a2aAgentUrl, decryptedPayload)
      : undefined;
    const checks = await evaluatePolicies(bindings, outboundPayloadStr, {
      agentId: request.sender,
      direction: 'outbound',
      agentStatus: senderPolicies.agentStatus,
      senderOrgId: senderPolicies.organizationId,
      recipientOrgId: recipientConfig?.organizationId,
      attestationLevel: 'unilateral',
      recipientUrl: a2aEndpoint,
      identity: senderPolicies.identityContext,
      ...(output
        ? {
            output,
            decisionModel: sessionServices.decisionModel,
            ...(stamped ? { correlationId: stamped } : {}),
            ...(senderSession ? { session: senderSession } : {}),
          }
        : {}),
    });
    outboundPolicyChecks.push(...checks);
  }

  const outboundHasDeny = outboundPolicyChecks.some(
    (c) => c.decision === 'deny',
  );

  // The sender's own output, after its verdict; never a source.
  if (senderSession) {
    const ledger = ledgerMessage(outboundPayloadStr);
    const host = a2aHost(a2aAgentUrl);
    await recordParts(senderSession, [
      {
        leg: 'message:outbound',
        kind: ledger.kind,
        label: outboundHasDeny ? deniedLabel(host) : host,
        from: {
          agentId: request.sender,
          ...(senderPolicies?.organizationId
            ? { orgId: senderPolicies.organizationId }
            : {}),
        },
        text: ledger.text,
      },
    ]);
  }

  // If outbound policy denies, block the message before it leaves the Verifier
  if (outboundHasDeny) {
    const deniedPolicy = outboundPolicyChecks.find(
      (c) => c.decision === 'deny',
    );
    console.log(
      `[UnilateralRouter] Outbound policy denied message: ${deniedPolicy?.policyName}`,
    );

    // Quarantine is an agent-state concern, orthogonal to the resolved
    // message-level response level — see shouldQuarantineFromChecks.
    const outboundLevel = deriveResponseLevel(outboundPolicyChecks);
    if (shouldQuarantineFromChecks(outboundPolicyChecks)) {
      // CR-027: Await and log quarantine result
      const quarantineOk = await handleQuarantine(
        request.sender,
        buildQuarantineReason(outboundPolicyChecks),
      );
      if (!quarantineOk) {
        console.error(
          `[UnilateralRouter] CRITICAL: Failed to quarantine agent ${request.sender} — message is still denied`,
        );
      }
    }

    const outboundMessage = createSecureMessage(
      request.sender,
      a2aAgentUrl,
      outboundPayloadStr,
    );
    const outboundCommitment = generateUnilateralCommitment(
      outboundMessage,
      'outbound',
      correlationId,
      a2aAgentUrl,
      false,
    );
    // Not archived, so for a sealed organization the plain hash goes:
    // keyed, or unverifiable (internal design notes).
    await commitUnarchived({
      commitment: outboundCommitment,
      content: outboundMessage.encryptedPayload,
      parties: [{ agentId: request.sender, policies: senderPolicies }],
    });

    reportUnilateralEvent(
      outboundCommitment,
      'outbound',
      request.sender,
      outboundLevel,
      outboundPolicyChecks,
    );
    dispatchObligations(outboundPolicyChecks, 'outbound', outboundCommitment);

    return {
      success: false,
      correlationId,
      error: `Blocked by outbound policy: ${deniedPolicy?.policyName}`,
      commitments: { outbound: {} },
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  // Step 5b: Apply outbound redaction if any checks resolved to 'redact'
  let outboundContentForSend = outboundPayloadStr;
  let outboundPayloadForSend = decryptedPayload;
  const redactedOutbound = applyRedaction(
    outboundPayloadStr,
    outboundPolicyChecks,
  );
  if (redactedOutbound !== outboundPayloadStr) {
    outboundContentForSend = redactedOutbound;
    try {
      outboundPayloadForSend = JSON.parse(redactedOutbound);
    } catch {
      outboundPayloadForSend = redactedOutbound;
    }
  }

  // Step 5b-ii: Transitive delegation enforcement on unilateral sends (#2811, #2812).
  // Prevents a delegated agent B from escaping off-grid to an unattested A2A
  // endpoint C when any ancestor forbids unattested targets, caps hops, bans
  // external re-delegation, classifies data confidential/restricted, or binds
  // `block-unilateral` / `same-org-only` / content policies.
  const explicitDelegationToken =
    extractDelegationTokenFromPayload(decryptedPayload);
  const activeDelRes = await resolveActiveDelegation({
    actingAgentId: request.sender,
    actingOrgId: senderPolicies?.organizationId,
    correlationId,
    explicitToken: explicitDelegationToken,
  });
  if (!activeDelRes.ok) {
    const deniedMsg = createSecureMessage(
      request.sender,
      a2aAgentUrl,
      outboundContentForSend,
    );
    const deniedCommitment = generateUnilateralCommitment(
      deniedMsg,
      'outbound',
      correlationId,
      a2aAgentUrl,
      false,
    );
    await commitUnarchived({
      commitment: deniedCommitment,
      content: deniedMsg.encryptedPayload,
      parties: [{ agentId: request.sender, policies: senderPolicies }],
    });
    reportUnilateralEvent(
      deniedCommitment,
      'outbound',
      request.sender,
      'block',
      outboundPolicyChecks,
      'delegation-token-invalid',
    );
    return {
      success: false,
      correlationId,
      error: activeDelRes.error,
      commitments: { outbound: {} },
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }
  const activeDelegation = activeDelRes.delegation;

  const hopConstraintCheck = checkDelegationHopConstraints({
    activeDelegation,
    actingOrgId: senderPolicies?.organizationId,
    recipientOrgId: recipientConfig?.organizationId,
    isUnattestedRecipient: true,
  });
  if (!hopConstraintCheck.allowed) {
    const deniedMsg = createSecureMessage(
      request.sender,
      a2aAgentUrl,
      outboundContentForSend,
    );
    const deniedCommitment = generateUnilateralCommitment(
      deniedMsg,
      'outbound',
      correlationId,
      a2aAgentUrl,
      false,
    );
    await commitUnarchived({
      commitment: deniedCommitment,
      content: deniedMsg.encryptedPayload,
      parties: [{ agentId: request.sender, policies: senderPolicies }],
    });
    const reasonCode =
      hopConstraintCheck.reasonCode ?? 'delegation-constraint-denied';
    const rootAncestorId = activeDelegation?.act[0]?.agentId;
    const downstreamCheck = buildDelegationConstraintDenyCheck(
      hopConstraintCheck.opaqueCrossOrg
        ? 'delegation-policy-denied'
        : reasonCode,
      hopConstraintCheck.error ?? 'Blocked by delegation constraint',
    );
    if (hopConstraintCheck.opaqueCrossOrg && rootAncestorId) {
      const upstreamCheck = buildDelegationConstraintDenyCheck(
        reasonCode,
        hopConstraintCheck.detailedError ??
          hopConstraintCheck.error ??
          'Blocked by delegation constraint',
      );
      reportUnilateralEvent(
        deniedCommitment,
        'outbound',
        rootAncestorId,
        'block',
        [upstreamCheck],
        'delegation-policy-check',
        buildDelegationAuditMetadata(activeDelegation, rootAncestorId),
      );
    }
    reportUnilateralEvent(
      deniedCommitment,
      'outbound',
      request.sender,
      'block',
      [...outboundPolicyChecks, downstreamCheck],
      hopConstraintCheck.opaqueCrossOrg
        ? 'delegation-policy-denied'
        : reasonCode,
      buildDelegationAuditMetadata(
        activeDelegation,
        hopConstraintCheck.opaqueCrossOrg ? undefined : rootAncestorId,
      ),
    );
    return {
      success: false,
      correlationId,
      error: hopConstraintCheck.error ?? 'Blocked by delegation constraint',
      commitments: { outbound: {} },
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  const transitiveResult = await evaluateTransitiveAncestorPolicies({
    activeDelegation,
    actingAgentId: request.sender,
    actingOrgId: senderPolicies?.organizationId,
    leg: 'messages',
    direction: 'outbound',
    content: outboundContentForSend,
    recipientOrgId: recipientConfig?.organizationId,
    attestationLevel: 'unilateral',
    recipientUrl: a2aEndpoint,
    correlationId,
  });

  if (transitiveResult.sameOrgChecks.length > 0) {
    outboundPolicyChecks.push(...transitiveResult.sameOrgChecks);
  }
  const transitiveRedacts = [
    ...transitiveResult.sameOrgChecks,
    ...transitiveResult.crossOrgRedactChecks,
  ];
  if (!transitiveResult.denied && transitiveRedacts.length > 0) {
    const redactedByAncestor = applyRedaction(
      outboundContentForSend,
      transitiveRedacts,
    );
    if (redactedByAncestor !== outboundContentForSend) {
      outboundContentForSend = redactedByAncestor;
      try {
        outboundPayloadForSend = JSON.parse(redactedByAncestor);
      } catch {
        outboundPayloadForSend = redactedByAncestor;
      }
    }
  }
  if (transitiveResult.denied) {
    const deniedMsg = createSecureMessage(
      request.sender,
      a2aAgentUrl,
      outboundContentForSend,
    );
    const deniedCommitment = generateUnilateralCommitment(
      deniedMsg,
      'outbound',
      correlationId,
      a2aAgentUrl,
      false,
    );
    await commitUnarchived({
      commitment: deniedCommitment,
      content: deniedMsg.encryptedPayload,
      parties: [{ agentId: request.sender, policies: senderPolicies }],
    });
    for (const rec of transitiveResult.ancestorAuditRecords) {
      reportUnilateralEvent(
        deniedCommitment,
        'outbound',
        rec.ancestorAgentId,
        deriveResponseLevel(rec.checks),
        rec.checks,
        'delegation-policy-check',
        buildDelegationAuditMetadata(activeDelegation, rec.ancestorAgentId),
      );
    }
    reportUnilateralEvent(
      deniedCommitment,
      'outbound',
      request.sender,
      'block',
      transitiveResult.opaqueCrossOrg ? [] : outboundPolicyChecks,
      'delegation-policy-denied',
      buildDelegationAuditMetadata(
        activeDelegation,
        transitiveResult.opaqueCrossOrg
          ? undefined
          : transitiveResult.enforcingAncestorId,
      ),
    );
    return {
      success: false,
      correlationId,
      error: transitiveResult.error ?? 'Blocked by upstream delegation policy',
      commitments: { outbound: {} },
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  // Step 5c: Enforce a Spellguard-managed recipient's inbound boundary before
  // delivering over HTTP (#2782). Without this, a managed recipient with
  // `same-org-only` bound can still receive cross-org A2A requests whenever
  // its separate visibility rule permits the sender.
  let recipientInboundChecks: PolicyCheckResult[] = [];
  if (recipientAgentId && recipientConfig) {
    const recipientInboundBindings = filterByScope(
      recipientConfig.inbound,
      'messages',
    );
    recipientInboundChecks = await evaluatePolicies(
      recipientInboundBindings,
      outboundContentForSend,
      {
        agentId: recipientAgentId,
        direction: 'inbound',
        agentStatus: recipientConfig.agentStatus,
        senderOrgId: senderPolicies?.organizationId,
        recipientOrgId: recipientConfig.organizationId,
        attestationLevel: 'unilateral',
        recipientUrl: a2aEndpoint,
        identity: recipientConfig.identityContext,
      },
    );
    const recipientDenied = recipientInboundChecks.find(
      (c) => c.decision === 'deny',
    );
    if (recipientDenied) {
      const recipientLevel = deriveResponseLevel(recipientInboundChecks);
      if (shouldQuarantineFromChecks(recipientInboundChecks)) {
        const quarantineOk = await handleQuarantine(
          recipientAgentId,
          buildQuarantineReason(recipientInboundChecks),
        );
        if (!quarantineOk) {
          console.error(
            `[UnilateralRouter] CRITICAL: Failed to quarantine recipient ${recipientAgentId} — message is still denied`,
          );
        }
      }

      const deniedMessage = createSecureMessage(
        request.sender,
        a2aAgentUrl,
        outboundContentForSend,
      );
      const deniedCommitment = generateUnilateralCommitment(
        deniedMessage,
        'outbound',
        correlationId,
        a2aAgentUrl,
        false,
      );
      await commitUnarchived({
        commitment: deniedCommitment,
        content: deniedMessage.encryptedPayload,
        parties: unilateralParties(),
      });
      reportUnilateralEvent(
        deniedCommitment,
        'outbound',
        request.sender,
        'block',
        outboundPolicyChecks,
      );
      reportUnilateralEvent(
        deniedCommitment,
        'inbound',
        recipientAgentId,
        recipientLevel,
        recipientInboundChecks,
      );
      dispatchObligations(
        recipientInboundChecks,
        'inbound',
        deniedCommitment,
        recipientAgentId,
      );

      return {
        success: false,
        correlationId,
        error: `Blocked by recipient inbound policy: ${recipientDenied.policyName}`,
        commitments: { outbound: {} },
        warnings: warnings.length > 0 ? warnings : undefined,
      };
    }

    // Apply any recipient inbound redactions before the HTTP POST (#2782).
    const redactedForRecipient = applyRedaction(
      outboundContentForSend,
      recipientInboundChecks,
    );
    if (redactedForRecipient !== outboundContentForSend) {
      outboundContentForSend = redactedForRecipient;
      try {
        outboundPayloadForSend = JSON.parse(redactedForRecipient);
      } catch {
        outboundPayloadForSend = redactedForRecipient;
      }
    }
  }

  // Preserve transitive delegation when HTTP A2A resolves to a Spellguard-managed
  // recipient: mint the recipient-bound next-hop token, cache it server-side,
  // and pass it via structured HTTP headers (and object payload) so onward hops
  // inherit the chain even when `toA2ARequest` extracts only a text field.
  const a2aDelegationHeaders: Record<string, string> = {};
  if (recipientAgentId) {
    const nextHop = await mintNextHopDelegation({
      parentDelegation: activeDelegation,
      senderAgentId: request.sender,
      senderPolicies,
      recipientAgentId,
      recipientOrgId: recipientConfig?.organizationId,
      correlationId,
    });
    recordDelegationForRecipient(
      correlationId,
      recipientAgentId,
      nextHop.payload,
    );
    a2aDelegationHeaders['X-Spellguard-Correlation-Id'] = correlationId;
    if (nextHop.token) {
      a2aDelegationHeaders['X-Spellguard-Delegation'] = nextHop.token;
    }
  }

  // Step 6: Create outbound message and commitment
  const outboundMessage = createSecureMessage(
    request.sender,
    a2aAgentUrl,
    outboundContentForSend,
  );

  // Initially mark as not reachable (will update if successful)
  const outboundCommitment = generateUnilateralCommitment(
    outboundMessage,
    'outbound',
    correlationId,
    a2aAgentUrl,
    false, // Will update after send attempt
  );

  // Step 7: Convert to A2A format and send
  const method = request.method || 'tasks/send';
  const a2aRequest = toA2ARequest(outboundPayloadForSend, method);

  console.log(`[UnilateralRouter] Sending to A2A agent: ${a2aAgentUrl}`);

  const sendResult = await sendToA2AAgent(
    a2aAgentUrl,
    a2aRequest,
    a2aDelegationHeaders,
  );

  // Update reachability based on result
  outboundCommitment.reachable =
    sendResult.success || sendResult.httpStatus !== undefined;
  outboundCommitment.httpStatus = sendResult.httpStatus;

  // Step 8: Log and archive outbound commitment. Sealed to the parties in
  // `unilateralParties()` — the local sender's organization and, when the A2A
  // URL resolves to a managed recipient, that recipient's organization too
  // (internal design notes).
  const outboundArchive = await prepareArchive({
    commitment: outboundCommitment,
    plaintext: JSON.stringify({
      sender: request.sender,
      recipient: a2aAgentUrl,
      content: outboundContentForSend,
      timestamp: new Date(outboundMessage.timestamp).toISOString(),
      direction: 'outbound',
      attestationLevel: 'unilateral',
    }),
    parties: unilateralParties(),
  });

  const [outboundLogResult, outboundArchiveResult] = await Promise.allSettled([
    logCommitment(outboundCommitment),
    outboundArchive.kind === 'write'
      ? archiveMessage(
          outboundMessage,
          outboundCommitment,
          outboundArchive.options,
        )
      : Promise.resolve(null),
  ]);

  const outboundCommitmentId =
    outboundLogResult.status === 'fulfilled' ? outboundLogResult.value : null;
  const outboundArchiveId =
    outboundArchiveResult.status === 'fulfilled'
      ? outboundArchiveResult.value
      : null;

  if (!outboundCommitmentId) {
    warnings.push(
      `${getCommitmentBackendName()} logging unavailable or failed`,
    );
  }
  if (!outboundArchiveId) {
    warnings.push(`${getArchiveBackendName()} archival unavailable or failed`);
  }

  // Determine outbound response level (for reporting — send already allowed)
  const outboundResponseLevel = sendResult.success
    ? deriveResponseLevel(outboundPolicyChecks)
    : 'block';

  // Report outbound event to Management Server
  reportUnilateralEvent(
    outboundCommitment,
    'outbound',
    request.sender,
    outboundResponseLevel,
    outboundPolicyChecks,
    undefined,
    buildDelegationAuditMetadata(activeDelegation),
  );
  dispatchObligations(outboundPolicyChecks, 'outbound', outboundCommitment);

  for (const rec of transitiveResult.ancestorAuditRecords) {
    reportUnilateralEvent(
      outboundCommitment,
      'outbound',
      rec.ancestorAgentId,
      deriveResponseLevel(rec.checks),
      rec.checks,
      'delegation-policy-check',
      buildDelegationAuditMetadata(activeDelegation, rec.ancestorAgentId),
    );
  }

  // If a managed recipient's inbound checks ran (e.g. redaction or flag),
  // report its inbound verdict and dispatch its obligations on delivery (#2782).
  if (recipientAgentId && recipientInboundChecks.length > 0) {
    const recipientInboundLevel = deriveResponseLevel(recipientInboundChecks);
    reportUnilateralEvent(
      outboundCommitment,
      'inbound',
      recipientAgentId,
      recipientInboundLevel,
      recipientInboundChecks,
    );
    dispatchObligations(
      recipientInboundChecks,
      'inbound',
      outboundCommitment,
      recipientAgentId,
    );
  }

  // If send failed, return with outbound commitment only
  if (!sendResult.success) {
    console.log(
      `[UnilateralRouter] Failed to send to A2A agent: ${sendResult.error}`,
    );
    return {
      success: false,
      correlationId,
      error: sendResult.error,
      commitments: {
        outbound: {
          commitmentId: outboundCommitmentId || undefined,
          archiveId: outboundArchiveId || undefined,
        },
      },
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  // Step 9: Process inbound response
  const inboundResponse = sendResult.response;
  if (!inboundResponse) {
    return {
      success: false,
      correlationId,
      error: 'Unexpected: success but no response',
      commitments: {
        outbound: {
          commitmentId: outboundCommitmentId || undefined,
          archiveId: outboundArchiveId || undefined,
        },
      },
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  const inboundPolicy = options?.inboundPolicy || createDefaultInboundPolicy();
  const inboundCheck = enforceInboundPolicy(inboundResponse, inboundPolicy);

  if (inboundCheck.detections && inboundCheck.detections.length > 0) {
    warnings.push(...inboundCheck.detections);
  }

  const inboundPayloadStr = JSON.stringify(sendResult.response);

  // Step 9b: Enforce a Spellguard-managed recipient's outbound policy on its
  // A2A reply before returning it to the sender (#2782). Without this, a
  // managed recipient with outbound `same-org-only`, agent-conduct, or
  // redaction could return an unauthorized or unredacted reply whenever its
  // inbound policy permitted the request.
  let inboundContentAfterRecipientOutbound = inboundPayloadStr;
  let inboundFinalResponse = sendResult.response;
  let recipientOutboundChecks: PolicyCheckResult[] = [];
  if (recipientAgentId && recipientConfig) {
    const recipientOutboundBindings = filterByScope(
      recipientConfig.outbound,
      'messages',
    );
    const replyAsOutput = judgesOutputs(recipientOutboundBindings)
      ? replyOutput(request.sender, sendResult.response)
      : undefined;
    const recipientReplySession = replyAsOutput
      ? await openAgentSession(
          sessionServices,
          recipientAgentId,
          correlationId,
          recipientConfig,
          [senderPolicies],
        )
      : null;
    recipientOutboundChecks = await evaluatePolicies(
      recipientOutboundBindings,
      inboundContentAfterRecipientOutbound,
      {
        agentId: recipientAgentId,
        direction: 'outbound',
        agentStatus: recipientConfig.agentStatus,
        senderOrgId: recipientConfig.organizationId,
        recipientOrgId: senderPolicies?.organizationId,
        // The return leg targets the authenticated Spellguard sender
        // (verified via channel token in Step 1), not the replying agent's
        // own A2A URL.
        attestationLevel: 'bilateral',
        identity: recipientConfig.identityContext,
        ...(replyAsOutput
          ? {
              output: replyAsOutput,
              correlationId,
              decisionModel: sessionServices.decisionModel,
              ...(recipientReplySession
                ? { session: recipientReplySession }
                : {}),
            }
          : {}),
      },
    );
    const recipientOutboundDenied = recipientOutboundChecks.find(
      (c) => c.decision === 'deny',
    );
    if (recipientOutboundDenied) {
      const recipientOutboundLevel = deriveResponseLevel(
        recipientOutboundChecks,
      );
      if (shouldQuarantineFromChecks(recipientOutboundChecks)) {
        const quarantineOk = await handleQuarantine(
          recipientAgentId,
          buildQuarantineReason(recipientOutboundChecks),
        );
        if (!quarantineOk) {
          console.error(
            `[UnilateralRouter] CRITICAL: Failed to quarantine recipient ${recipientAgentId} — response is still denied`,
          );
        }
      }

      const deniedReplyMessage = createSecureMessage(
        a2aAgentUrl,
        request.sender,
        inboundContentAfterRecipientOutbound,
      );
      const deniedReplyCommitment = generateUnilateralCommitment(
        deniedReplyMessage,
        'inbound',
        correlationId,
        a2aAgentUrl,
        true,
        sendResult.httpStatus,
      );
      // Keep an outbound-denied reply sealed strictly to the replying
      // organization and omit the requester's inbound audit row for that
      // commitment so the requesting org cannot read denied content (#2367, #2782).
      const deniedReplyArchive = await prepareArchive({
        commitment: deniedReplyCommitment,
        plaintext: JSON.stringify({
          sender: a2aAgentUrl,
          recipient: request.sender,
          content: inboundContentAfterRecipientOutbound,
          timestamp: new Date(deniedReplyMessage.timestamp).toISOString(),
          direction: 'outbound',
          attestationLevel: 'unilateral',
        }),
        parties: [{ agentId: recipientAgentId, policies: recipientConfig }],
      });
      await Promise.allSettled([
        logCommitment(deniedReplyCommitment),
        deniedReplyArchive.kind === 'write'
          ? archiveMessage(
              deniedReplyMessage,
              deniedReplyCommitment,
              deniedReplyArchive.options,
            )
          : Promise.resolve(null),
      ]);

      reportUnilateralEvent(
        deniedReplyCommitment,
        'outbound',
        recipientAgentId,
        recipientOutboundLevel,
        recipientOutboundChecks,
      );
      dispatchObligations(
        recipientOutboundChecks,
        'outbound',
        deniedReplyCommitment,
        recipientAgentId,
      );

      return {
        success: false,
        correlationId,
        error: `Blocked by recipient outbound policy: ${recipientOutboundDenied.policyName}`,
        commitments: {
          outbound: {
            commitmentId: outboundCommitmentId || undefined,
            archiveId: outboundArchiveId || undefined,
          },
          inbound: {},
        },
        warnings: warnings.length > 0 ? warnings : undefined,
      };
    }

    const redactedByRecipient = applyRedaction(
      inboundContentAfterRecipientOutbound,
      recipientOutboundChecks,
    );
    if (redactedByRecipient !== inboundContentAfterRecipientOutbound) {
      inboundContentAfterRecipientOutbound = redactedByRecipient;
      try {
        inboundFinalResponse = JSON.parse(redactedByRecipient) as A2AResponse;
      } catch {
        inboundFinalResponse = redactedByRecipient as unknown as A2AResponse;
      }
    }
  }

  // Create inbound message and commitment AFTER any recipient outbound
  // redaction so the shared archive never exposes text redacted by the
  // replying organization (#2782).
  const inboundMessage = createSecureMessage(
    a2aAgentUrl,
    request.sender,
    inboundContentAfterRecipientOutbound,
  );

  const inboundCommitment = generateUnilateralCommitment(
    inboundMessage,
    'inbound',
    correlationId,
    a2aAgentUrl,
    true,
    sendResult.httpStatus,
  );

  let inboundContentForSender = inboundContentAfterRecipientOutbound;

  // Step 10: Run management-configured inbound policy checks BEFORE returning
  const inboundPolicyChecks: PolicyCheckResult[] = [];
  if (senderPolicies) {
    const checks = await evaluatePolicies(
      filterByScope(senderPolicies.inbound, 'messages'),
      inboundContentForSender,
      {
        agentId: request.sender,
        direction: 'inbound',
        agentStatus: senderPolicies.agentStatus,
        senderOrgId: recipientConfig?.organizationId,
        recipientOrgId: senderPolicies.organizationId,
        attestationLevel: 'unilateral',
        recipientUrl: a2aEndpoint,
        identity: senderPolicies.identityContext,
      },
    );
    inboundPolicyChecks.push(...checks);
  }

  // Apply inbound redaction if any checks resolved to 'redact'
  const redactedInbound = applyRedaction(
    inboundContentForSender,
    inboundPolicyChecks,
  );
  if (redactedInbound !== inboundContentForSender) {
    inboundContentForSender = redactedInbound;
    try {
      inboundFinalResponse = JSON.parse(redactedInbound) as A2AResponse;
    } catch {
      inboundFinalResponse = redactedInbound as unknown as A2AResponse;
    }
  }

  const inboundHasDeny = inboundPolicyChecks.some((c) => c.decision === 'deny');

  // If inbound policy denies, block the response from reaching the sender
  if (inboundHasDeny) {
    const deniedPolicy = inboundPolicyChecks.find((c) => c.decision === 'deny');
    console.log(
      `[UnilateralRouter] Inbound policy denied response: ${deniedPolicy?.policyName}`,
    );

    // Quarantine is an agent-state concern, orthogonal to the resolved
    // message-level response level — see shouldQuarantineFromChecks.
    const inboundLevel = deriveResponseLevel(inboundPolicyChecks);
    if (shouldQuarantineFromChecks(inboundPolicyChecks)) {
      // CR-027: Await and log quarantine result
      const quarantineOk = await handleQuarantine(
        request.sender,
        buildQuarantineReason(inboundPolicyChecks),
      );
      if (!quarantineOk) {
        console.error(
          `[UnilateralRouter] CRITICAL: Failed to quarantine agent ${request.sender} — response is still denied`,
        );
      }
    }

    // Log and archive the inbound commitment (for audit trail)
    const deniedInboundArchive = await prepareArchive({
      commitment: inboundCommitment,
      plaintext: JSON.stringify({
        sender: a2aAgentUrl,
        recipient: request.sender,
        content: inboundContentAfterRecipientOutbound,
        timestamp: new Date(inboundMessage.timestamp).toISOString(),
        direction: 'inbound',
        attestationLevel: 'unilateral',
      }),
      parties: unilateralParties(),
    });

    await Promise.allSettled([
      logCommitment(inboundCommitment),
      deniedInboundArchive.kind === 'write'
        ? archiveMessage(
            inboundMessage,
            inboundCommitment,
            deniedInboundArchive.options,
          )
        : Promise.resolve(null),
    ]);

    reportUnilateralEvent(
      inboundCommitment,
      'inbound',
      request.sender,
      inboundLevel,
      inboundPolicyChecks,
    );
    dispatchObligations(inboundPolicyChecks, 'inbound', inboundCommitment);

    if (recipientAgentId && recipientOutboundChecks.length > 0) {
      const recipientOutboundLevel = deriveResponseLevel(
        recipientOutboundChecks,
      );
      reportUnilateralEvent(
        inboundCommitment,
        'outbound',
        recipientAgentId,
        recipientOutboundLevel,
        recipientOutboundChecks,
      );
      dispatchObligations(
        recipientOutboundChecks,
        'outbound',
        inboundCommitment,
        recipientAgentId,
      );
    }

    return {
      success: false,
      correlationId,
      error: `Blocked by inbound policy: ${deniedPolicy?.policyName}`,
      commitments: {
        outbound: {
          commitmentId: outboundCommitmentId || undefined,
          archiveId: outboundArchiveId || undefined,
        },
        inbound: {},
      },
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  // Step 11: Log and archive inbound commitment
  const inboundArchive = await prepareArchive({
    commitment: inboundCommitment,
    plaintext: JSON.stringify({
      sender: a2aAgentUrl,
      recipient: request.sender,
      content: inboundContentAfterRecipientOutbound,
      timestamp: new Date(inboundMessage.timestamp).toISOString(),
      direction: 'inbound',
      attestationLevel: 'unilateral',
    }),
    parties: unilateralParties(),
  });

  const [inboundLogResult, inboundArchiveResult] = await Promise.allSettled([
    logCommitment(inboundCommitment),
    inboundArchive.kind === 'write'
      ? archiveMessage(
          inboundMessage,
          inboundCommitment,
          inboundArchive.options,
        )
      : Promise.resolve(null),
  ]);

  const inboundCommitmentId =
    inboundLogResult.status === 'fulfilled' ? inboundLogResult.value : null;
  const inboundArchiveId =
    inboundArchiveResult.status === 'fulfilled'
      ? inboundArchiveResult.value
      : null;

  if (!inboundCommitmentId) {
    warnings.push(
      `${getCommitmentBackendName()} logging unavailable or failed for inbound`,
    );
  }
  if (!inboundArchiveId) {
    warnings.push(
      `${getArchiveBackendName()} archival unavailable or failed for inbound`,
    );
  }

  // Determine inbound response level using 6-value priority system
  const baseInboundLevel = inboundCheck.allowed ? 'allow' : 'flag';
  const managedInboundLevel = deriveResponseLevel(inboundPolicyChecks);
  // Pick the higher-priority level between legacy policy and managed policy checks
  const inboundResponseLevel = resolveResponseLevel([
    baseInboundLevel,
    managedInboundLevel,
  ]);

  // Report inbound event to Management Server
  reportUnilateralEvent(
    inboundCommitment,
    'inbound',
    request.sender,
    inboundResponseLevel,
    inboundPolicyChecks,
  );
  dispatchObligations(inboundPolicyChecks, 'inbound', inboundCommitment);

  if (recipientAgentId && recipientOutboundChecks.length > 0) {
    const recipientOutboundLevel = deriveResponseLevel(recipientOutboundChecks);
    reportUnilateralEvent(
      inboundCommitment,
      'outbound',
      recipientAgentId,
      recipientOutboundLevel,
      recipientOutboundChecks,
    );
    dispatchObligations(
      recipientOutboundChecks,
      'outbound',
      inboundCommitment,
      recipientAgentId,
    );
  }

  console.log(
    `[UnilateralRouter] Successfully routed: ${request.sender} -> ${a2aAgentUrl} (correlation: ${correlationId})`,
  );

  return {
    success: true,
    correlationId,
    response: inboundFinalResponse,
    commitments: {
      outbound: {
        commitmentId: outboundCommitmentId || undefined,
        archiveId: outboundArchiveId || undefined,
      },
      inbound: {
        commitmentId: inboundCommitmentId || undefined,
        archiveId: inboundArchiveId || undefined,
      },
    },
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
