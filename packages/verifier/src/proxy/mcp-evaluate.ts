// SPDX-License-Identifier: Apache-2.0

/**
 * MCP Evaluate Endpoint Handler
 *
 * Evaluates MCP proxy traffic against agent policies using the existing
 * evaluatePolicies pipeline. Supports single and batch evaluation modes.
 *
 * It is MCP Guard's route, and the one route for a tool call's check: the MCP
 * guards and the SDK's tool wrappers (platform `sdk`) all call it, and every
 * answer is signed (proxy/verdict-signing.ts).
 *
 * Route: POST /v1/mcp/evaluate
 * Auth: Management JWT via Authorization: Bearer <token>
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuditCommitment } from '@spellguard/amp';
import type { Context } from 'hono';

import { verifyAndExtractAgentPublicKey } from '../auth/management-jwt';
import { getAgentPolicies } from '../management/policy-cache';
import { reportBilateralEvent } from '../management/reporter';
import { readCorrelationId } from '../session/keys';
import type { SessionServices } from '../session/runtime';
import { archiveLegContent, previewAllowed } from './archive-seal';
import {
  OPAQUE_UPSTREAM_DENY_MESSAGE,
  type ToolActionMetadata,
  buildCrossOrgAncestorAuditCommitment,
  buildDelegationAuditMetadata,
  evaluateTransitiveAncestorPolicies,
  resolveActiveDelegation,
  sanitizeCrossOrgAuditChecks,
} from './delegation';
import {
  type ResponseLevel,
  mapResponseLevel,
  resolveResponseLevel,
} from './effect-handlers';
import { evaluatePolicies, filterByScope } from './policy-evaluator';
import type { PolicyCheckResult } from './policy-evaluator';
import type {
  ContentPart,
  NormalizedIdentityClaims,
  ResolvedPolicyBinding,
  ResolvedPolicyConfig,
} from './policy-evaluator-types';
import {
  type ToolCallOrigin,
  type ToolCheckAnswer,
  checkToolCall,
  toolCheckAnswer,
} from './tool-check';

// ── Request / Response Types ──────────────────────────────────────────

interface McpEvaluateRequestSingle {
  agentId: string;
  platform?: string;
  direction: 'inbound' | 'outbound';
  tool?: string;
  context?: Record<string, unknown>;
  content: ContentPart[];
  /**
   * Optional conversation id, validated like the tool check's. A tool call's
   * check joins that conversation's session ledger, as the SDK's tool check
   * does; a channel message has none (internal design notes
   * §4.3).
   */
  correlationId?: unknown;
  /**
   * A tool call's arguments as the caller holds them, sent by a caller that
   * has them structured (the SDK's tool wrappers, on both checks). With
   * `params` or `result` present the check reads them rather than parsing
   * `content`, so the call is judged, hashed and recorded exactly as the SDK
   * sends it. `content` is still the call as text, for the traffic preview.
   */
  params?: unknown;
  /** The tool's result as the caller holds it, on an inbound check. */
  result?: unknown;
  /** Optional Verifier-signed delegation token propagated from inbound (#2811). */
  delegationToken?: unknown;
  /** Optional Phase-3 tool action capability/cost metadata (#2813). */
  toolMeta?: ToolActionMetadata;
  /** Optional MCP tool annotations (`readOnlyHint`, `destructiveHint`). */
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

/**
 * The platform the SDK's tool wrappers name: the call is the agent's own
 * tool, defined in its code, checked as MCP Guard checks a tool server's.
 */
export const SDK_TOOLS_PLATFORM = 'sdk';

/** Who made the call, from the platform the caller names. */
function callOrigin(platform: unknown): ToolCallOrigin {
  return platform === SDK_TOOLS_PLATFORM ? 'sdk' : 'mcp';
}

/**
 * Header carrying the shared secret proving a `/v1/mcp/evaluate` request came
 * from a Verifier-trusted MCP Guard proxy (outside the acting agent's trust
 * boundary), distinct from the agent's own Management Bearer JWT.
 */
export const MCP_GUARD_SECRET_HEADER = 'X-Spellguard-Mcp-Guard-Secret';

/**
 * True ONLY when `MCP_GUARD_TRUSTED_SECRET` is configured on the Verifier and
 * the incoming request presents a matching `X-Spellguard-Mcp-Guard-Secret`
 * header (verified in constant time). Without this proof, caller-supplied
 * `annotations` and `toolMeta` cannot relax `readOnly` or
 * `requireHumanApproval` delegation constraints.
 */
function isAuthenticatedMcpGuardRequest(c: Context): boolean {
  const configured = process.env.MCP_GUARD_TRUSTED_SECRET?.trim();
  if (!configured) return false;
  const presented = c.req.header(MCP_GUARD_SECRET_HEADER)?.trim();
  if (!presented) return false;
  const a = createHash('sha256').update(configured, 'utf8').digest();
  const b = createHash('sha256').update(presented, 'utf8').digest();
  return timingSafeEqual(a, b);
}

interface McpBatchMessage {
  messageId: string;
  content: ContentPart[];
  context?: Record<string, unknown>;
}

interface McpEvaluateRequestBatch {
  agentId: string;
  platform?: string;
  direction: 'inbound' | 'outbound';
  batch: true;
  messages: McpBatchMessage[];
  /** As on a single request; applies to every message in the batch. */
  correlationId?: unknown;
  /** Optional Verifier-signed delegation token for all messages in the batch. */
  delegationToken?: unknown;
}

type McpEvaluateRequest = McpEvaluateRequestSingle | McpEvaluateRequestBatch;

interface Detection {
  engine: string;
  policy: string;
  confidence: number;
  detail?: string;
}

interface Redaction {
  start: number;
  end: number;
  replacement: string;
}

/**
 * A verdict. A tool call's also carries the SDK's reading of it
 * (`ToolCheckAnswer`: `effect`, which keeps `redact` apart from `flag`, the
 * denying policy's `message`, and a rate limit's `retryAfter`), so the SDK's
 * tool wrappers read the same decision on either route.
 */
interface McpEvaluateResult extends Partial<ToolCheckAnswer> {
  result: 'allow' | 'block' | 'flag';
  detections: Detection[];
  redactions: Redaction[];
}

interface McpEvaluateResultWithId extends McpEvaluateResult {
  messageId: string;
}

/**
 * One check: the caller's answer, and the policies' decision as resolved.
 * `answer.result` reads both a flag and a redaction as `flag`; the traffic
 * report needs them apart (`trafficPreview`).
 */
interface Evaluation {
  answer: McpEvaluateResult;
  level: ResponseLevel;
  /** A tool call's audit row. A channel message's check writes none. */
  auditLogId?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────

/**
 * Flatten typed content array to a single string for policy evaluation.
 */
function flattenContent(content: ContentPart[]): string {
  return content.map((c) => c.value).join('\n');
}

/**
 * Map PolicyDetection[] from multiple PolicyCheckResults to the simpler
 * MCP Detection[] format.
 */
function mapDetections(checks: PolicyCheckResult[]): Detection[] {
  const detections: Detection[] = [];
  for (const check of checks) {
    if (check.detections.length === 0) continue;
    for (const d of check.detections) {
      detections.push({
        engine: check.policyType ?? 'unknown',
        policy: check.policyName,
        confidence: d.confidence,
        detail: d.message,
      });
    }
  }
  return detections;
}

/**
 * Map RedactionMetadata from PolicyCheckResults to the simpler
 * MCP Redaction[] format.
 */
function mapRedactions(checks: PolicyCheckResult[]): Redaction[] {
  const redactions: Redaction[] = [];
  for (const check of checks) {
    if (!check.redactionMetadata) continue;
    for (const span of check.redactionMetadata.spans) {
      redactions.push({
        start: span.start,
        end: span.end,
        replacement: '[content removed by Spellguard]',
      });
    }
  }
  return redactions;
}

/**
 * Resolve policy bindings for an agent from the management server.
 * All bindings are fetched server-side — callers cannot supply their own
 * to prevent SSRF via externalEndpoint.
 */
async function resolveBindings(
  agentId: string,
  direction: 'inbound' | 'outbound',
): Promise<{
  bindings: ResolvedPolicyBinding[];
  identity?: NormalizedIdentityClaims[];
  /** The agent's policies, for a tool call's check (proxy/tool-check.ts). */
  config?: ResolvedPolicyConfig;
  /**
   * Whether a content preview may leave the Verifier with the traffic
   * report: only for an organization known not to be sealed
   * (internal design notes).
   */
  previewAllowed: boolean;
  error?: string;
}> {
  const agentPolicies = await getAgentPolicies(agentId);
  if (!agentPolicies) {
    return {
      bindings: [],
      previewAllowed: false,
      error: 'Policy data unavailable for agent',
    };
  }

  const directionBindings =
    direction === 'inbound' ? agentPolicies.inbound : agentPolicies.outbound;
  return {
    bindings: directionBindings,
    identity: agentPolicies.identityContext,
    config: agentPolicies,
    previewAllowed: previewAllowed(agentPolicies),
  };
}

/**
 * Infer which policy leg an MCP evaluation represents from its structured
 * context. Channel traffic is a message unless the caller explicitly names a
 * tool. Treating every MCP evaluation as a tool call made tool-only shell
 * policies scan ordinary Slack Markdown.
 */
function evaluationScope(
  context?: Record<string, unknown>,
  tool?: string,
): 'messages' | 'tools' {
  return tool || typeof context?.tool === 'string' ? 'tools' : 'messages';
}

/**
 * A tool evaluation's arguments. The tool guards send one content part holding
 * the arguments as a JSON object; anything else carries no structured
 * arguments, and a parameter constraint then has nothing to check.
 */
function toolArguments(
  content: ContentPart[],
): Record<string, unknown> | undefined {
  if (content.length !== 1) return undefined;
  try {
    const parsed: unknown = JSON.parse(content[0].value);
    return parsed !== null &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function evaluationToolName(
  context?: Record<string, unknown>,
  tool?: string,
): string | undefined {
  if (tool) return tool;
  return typeof context?.tool === 'string' ? context.tool : undefined;
}

/** What a single evaluation needs besides its content. */
interface EvaluationInput {
  agentId: string;
  direction: 'inbound' | 'outbound';
  bindings: ResolvedPolicyBinding[];
  scope: 'messages' | 'tools';
  toolName?: string;
  identity?: NormalizedIdentityClaims[];
  correlationId?: string;
  delegationToken?: string;
  toolMeta?: ToolActionMetadata;
  /** The agent's policies; a tool call's check needs all of them. */
  config?: ResolvedPolicyConfig;
  sessionServices: SessionServices;
  /** Who made a tool call: an MCP guard, or the SDK's tool wrappers. */
  origin: ToolCallOrigin;
  /** True only when the Verifier authenticated a trusted MCP Guard proxy. */
  trustedMcpProvenance?: boolean;
  /** A tool call's structured arguments and result, when the caller sent them. */
  toolCall?: { params?: unknown; result?: unknown };
}

/**
 * Evaluate a single content payload against resolved bindings.
 *
 * A tool call is the same check the SDK's tool wrapper asks for (the call's
 * arguments outbound, its result inbound), so it runs the one tool check
 * (proxy/tool-check.ts): the same policies on the same payload, the
 * conversation's session, quarantine, and a tamper-evident `tool-check` audit
 * row. A channel message is checked on the message leg.
 */
async function evaluateSingle(
  content: ContentPart[],
  input: EvaluationInput,
): Promise<Evaluation> {
  const { agentId, direction, bindings, scope, toolName } = input;
  const flatContent = flattenContent(content);

  if (scope === 'tools' && toolName && input.config) {
    const { toolCall } = input;
    const outcome = await checkToolCall(
      {
        agentId,
        phase: direction === 'outbound' ? 'input' : 'output',
        toolName,
        // The structured call when the caller sent it (the SDK sends the
        // arguments on both checks, as it did on /v1/tools/check). Otherwise
        // outbound content is the call's arguments, and inbound content is
        // the tool's result, which is not a set of parameters.
        ...(toolCall
          ? {
              params: toolCall.params,
              ...(direction === 'inbound' ? { result: toolCall.result } : {}),
            }
          : direction === 'outbound'
            ? { params: toolArguments(content) ?? flatContent }
            : { result: flatContent }),
        correlationId: input.correlationId,
        delegationToken: input.delegationToken,
        toolMeta: input.toolMeta,
        agentPolicies: input.config,
        via: 'mcp',
        origin: input.origin,
        trustedMcpProvenance: input.trustedMcpProvenance,
      },
      input.sessionServices,
    );
    return {
      answer: {
        result: mapResponseLevel(outcome.responseLevel),
        detections: mapDetections(outcome.policyChecks),
        redactions: mapRedactions(outcome.policyChecks),
        ...toolCheckAnswer(outcome),
      },
      level: outcome.responseLevel,
      auditLogId: outcome.auditLogId,
    };
  }

  const activeDelRes = await resolveActiveDelegation({
    actingAgentId: agentId,
    actingOrgId: input.config?.organizationId,
    correlationId: input.correlationId,
    explicitToken: input.delegationToken,
  });
  if (!activeDelRes.ok) {
    return {
      answer: {
        result: 'block',
        detections: [
          {
            engine: 'delegation',
            policy: 'delegation-verification',
            confidence: 1,
            detail: activeDelRes.error,
          },
        ],
        redactions: [],
      },
      level: 'block',
    };
  }
  const activeDelegation = activeDelRes.delegation;

  const scopedBindings = filterByScope(bindings, scope);

  const ownChecks =
    scopedBindings.length === 0
      ? []
      : await evaluatePolicies(scopedBindings, flatContent, {
          agentId,
          direction,
          toolName,
          identity: input.identity,
          correlationId: input.correlationId,
        });

  const transitiveResult = await evaluateTransitiveAncestorPolicies({
    activeDelegation,
    actingAgentId: agentId,
    actingOrgId: input.config?.organizationId,
    leg: 'messages',
    direction,
    content: flatContent,
    correlationId: input.correlationId,
  });

  if (activeDelegation && transitiveResult.ancestorAuditRecords.length > 0) {
    const baseCommitment: AuditCommitment = {
      messageId: `mcp_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`,
      hash: '',
      sender: agentId,
      recipient: agentId,
      timestamp: Date.now(),
      attestationLevel: 'bilateral',
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    };
    const crossOrgCommitment =
      buildCrossOrgAncestorAuditCommitment(baseCommitment);
    const hasSameOrgRecord = transitiveResult.ancestorAuditRecords.some(
      (r) => !r.crossOrg,
    );
    // Archive full downstream content ONLY for same-org ancestor rows so a
    // cross-org ancestor org never gains archive access to downstream channel
    // messages via the commitment's `archiveRef`.
    if (hasSameOrgRecord) {
      archiveLegContent(baseCommitment, agentId, flatContent, direction);
    }
    for (const rec of transitiveResult.ancestorAuditRecords) {
      reportBilateralEvent(
        rec.crossOrg ? crossOrgCommitment : baseCommitment,
        resolveResponseLevel(rec.checks.map((c) => c.responseLevel)),
        rec.crossOrg ? sanitizeCrossOrgAuditChecks(rec.checks) : rec.checks,
        direction,
        rec.ancestorAgentId,
        'delegation-policy-check',
        {
          via: 'mcp',
          ...buildDelegationAuditMetadata(
            activeDelegation,
            rec.ancestorAgentId,
          ),
        },
      );
    }
  }

  const allChecks: PolicyCheckResult[] = [
    ...ownChecks,
    ...transitiveResult.sameOrgChecks,
  ];
  const crossOrgBlocked =
    (transitiveResult.denied && transitiveResult.opaqueCrossOrg) ||
    (!transitiveResult.denied &&
      transitiveResult.crossOrgRedactChecks.length > 0);

  if (crossOrgBlocked) {
    return {
      answer: {
        result: 'block',
        detections: [
          ...mapDetections(allChecks),
          {
            engine: 'delegation',
            policy: 'upstream-policy',
            confidence: 1,
            detail: OPAQUE_UPSTREAM_DENY_MESSAGE,
          },
        ],
        redactions: [],
      },
      level: 'block',
    };
  }

  // Honor same-org ancestor denials even when no individual policy check was
  // produced (for example, fail-closed when an ancestor's policy data could
  // not be loaded from Management).
  if (transitiveResult.denied) {
    const detections = mapDetections(allChecks);
    return {
      answer: {
        result: 'block',
        detections:
          detections.length > 0
            ? detections
            : [
                {
                  engine: 'delegation',
                  policy: 'delegation-policy',
                  confidence: 1,
                  detail:
                    transitiveResult.error ??
                    'Blocked by transitive delegation policy',
                },
              ],
        redactions: mapRedactions(allChecks),
      },
      level: 'block',
    };
  }

  if (scopedBindings.length === 0 && !activeDelegation) {
    return {
      answer: { result: 'allow', detections: [], redactions: [] },
      level: 'allow',
    };
  }

  const responseLevel = resolveResponseLevel(
    allChecks.map((c) => c.responseLevel),
  );

  return {
    answer: {
      result: mapResponseLevel(responseLevel),
      detections: mapDetections(allChecks),
      redactions: mapRedactions(allChecks),
    },
    level: responseLevel,
  };
}

// ── Auth ──────────────────────────────────────────────────────────────

/**
 * Validate the management token from the Authorization header.
 * Uses the existing management JWT verification mechanism.
 */
interface AuthSuccess {
  valid: true;
  claims: { agentId: string } | null;
}
interface AuthFailure {
  valid: false;
  status: number;
  error: string;
}

async function validateAuth(c: Context): Promise<AuthSuccess | AuthFailure> {
  const authHeader = c.req.header('Authorization');
  if (!authHeader) {
    return { valid: false, status: 401, error: 'Missing Authorization header' };
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return {
      valid: false,
      status: 401,
      error: 'Invalid Authorization header format',
    };
  }

  const token = parts[1];
  try {
    const claims = await verifyAndExtractAgentPublicKey(token);
    // null means MANAGEMENT_PUBLIC_KEY not configured -- allow in dev/mock mode
    if (claims === null) {
      return { valid: true, claims: null };
    }
    return { valid: true, claims: { agentId: claims.agentId } };
  } catch {
    return { valid: false, status: 401, error: 'Invalid or expired token' };
  }
}

// ── Request Validation ────────────────────────────────────────────────

function isBatchRequest(body: unknown): body is McpEvaluateRequestBatch {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body as McpEvaluateRequestBatch).batch === true
  );
}

function validateDirection(
  direction: unknown,
): direction is 'inbound' | 'outbound' {
  return direction === 'inbound' || direction === 'outbound';
}

function validateContentArray(content: unknown): content is ContentPart[] {
  if (!Array.isArray(content)) return false;
  return content.every(
    (c) =>
      typeof c === 'object' &&
      c !== null &&
      typeof c.type === 'string' &&
      typeof c.value === 'string',
  );
}

// ── Traffic Reporting ────────────────────────────────────────────────

/**
 * The result as the traffic report carries it. A detection's `detail` is the
 * engine's message, which can quote the content (a matched phrase, a URL, a
 * path), and Management stores it with the traffic record. So for an
 * organization not known to be off (sealed, or its state unknown) it stays
 * behind, like the content preview (internal design notes,
 * "Content outside the archive"); the dashboard then shows the detection's
 * type. The answer to the caller is not changed.
 */
function reportedResult(
  result: McpEvaluateResult,
  contentAllowed: boolean,
): McpEvaluateResult {
  if (contentAllowed) return result;
  return {
    ...result,
    detections: result.detections.map(({ detail: _detail, ...d }) => d),
  };
}

/**
 * The content the traffic report may carry: Management keeps it in clear, as
 * the row's Summary. None for an organization not known to be unsealed, and
 * none for a call a policy blocked or redacted (#2467): what the policy
 * stopped is what must not sit readable in the traffic store. A tool call's
 * full content is in the encrypted archive, behind its audit row
 * (`archiveLegContent`).
 */
function trafficPreview(
  content: ContentPart[],
  level: ResponseLevel,
  contentAllowed: boolean,
): string | undefined {
  if (!contentAllowed) return undefined;
  return level === 'allow' || level === 'flag'
    ? flattenContent(content)
    : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    ? value
    : undefined;
}

/**
 * Fire-and-forget traffic report to the management server.
 * The Verifier is the authoritative evaluator, so reporting from here
 * ensures traffic data matches the actual verdict.
 */
function reportTraffic(
  token: string,
  agentId: string,
  direction: string,
  result: McpEvaluateResult,
  platform?: string,
  context?: Record<string, unknown>,
  contentPreview?: string,
  tool?: string,
  auditLogId?: string,
): void {
  const managementUrl = process.env.MANAGEMENT_URL?.replace(/\/v1\/?$/, '');
  if (!managementUrl) return;

  fetch(`${managementUrl}/v1/connections/report-traffic`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      direction,
      result: result.result,
      detections: result.detections,
      platform,
      channel: context?.channel,
      // Optional extras an MCP Guard sends, so the record lands on its own
      // connection with the channel's name (#1501). Management checks the
      // connection belongs to the token's agent.
      channelName: optionalString(context?.channelName),
      connectionId: optionalString(context?.connectionId),
      tool: tool ?? context?.tool,
      // The call's audit row, which holds its content in the archive: the
      // agent's timeline opens it from this record.
      auditLogId,
      contentPreview:
        typeof contentPreview === 'string'
          ? contentPreview.slice(0, 200)
          : undefined,
      timestamp: new Date().toISOString(),
    }),
  }).catch(() => {
    // Non-fatal — don't block evaluation
  });
}

// ── Handler ───────────────────────────────────────────────────────────

/**
 * POST /v1/mcp/evaluate
 *
 * Evaluates MCP proxy traffic against the agent's policies.
 * Supports single and batch evaluation modes. `sessionServices` are the
 * Verifier's session ledger services, which a tool call's check uses as the
 * SDK's tool check does; without them a call has no session.
 */
export async function handleMcpEvaluate(
  c: Context,
  sessionServices: SessionServices = {},
): Promise<Response> {
  // 1. Auth
  const authResult = await validateAuth(c);
  if (!authResult.valid) {
    return c.json(
      { error: { code: 'INVALID_TOKEN', message: authResult.error } },
      authResult.status as 401,
    );
  }

  // 2. Parse body
  let body: McpEvaluateRequest;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { error: { code: 'BAD_REQUEST', message: 'Invalid JSON body' } },
      400,
    );
  }

  // 3. Common field validation
  if (!body.agentId || typeof body.agentId !== 'string') {
    return c.json(
      { error: { code: 'BAD_REQUEST', message: 'Missing or invalid agentId' } },
      400,
    );
  }

  // 4. Verify agentId matches JWT claims (prevents IDOR)
  if (authResult.claims && authResult.claims.agentId !== body.agentId) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'agentId does not match token' } },
      403,
    );
  }

  if (!validateDirection(body.direction)) {
    return c.json(
      {
        error: {
          code: 'BAD_REQUEST',
          message:
            'Missing or invalid direction (must be "inbound" or "outbound")',
        },
      },
      400,
    );
  }

  const correlation = readCorrelationId(body.correlationId);
  if (!correlation.ok) {
    return c.json(
      { error: { code: 'BAD_REQUEST', message: correlation.error } },
      400,
    );
  }
  const correlationId = correlation.value;
  const headerDelegation = c.req.header('X-Spellguard-Delegation');
  const delegationToken =
    typeof body.delegationToken === 'string' && body.delegationToken.length > 0
      ? body.delegationToken
      : headerDelegation && headerDelegation.length > 0
        ? headerDelegation
        : undefined;

  // Extract bearer token for traffic reporting
  const bearerToken = c.req.header('Authorization')?.split(' ')[1] ?? '';

  // 5. Resolve bindings once (shared across batch messages)
  const {
    bindings,
    identity,
    config,
    previewAllowed: sendPreview,
    error: bindingsError,
  } = await resolveBindings(body.agentId, body.direction);

  if (bindingsError) {
    // Fail-closed: cannot evaluate without policy data. `effect: 'block'` is
    // a decision the callers honour even fail-open: the Verifier is up and
    // says no (`@spellguard/ctls` verdict-client, `answerDenies`).
    return c.json(
      {
        effect: 'block',
        error: { code: 'BINDINGS_UNAVAILABLE', message: bindingsError },
      },
      503,
    );
  }

  const origin = callOrigin(body.platform);
  const trustedMcpProvenance =
    origin === 'mcp' && isAuthenticatedMcpGuardRequest(c);

  // 6. Dispatch based on batch vs single mode
  if (isBatchRequest(body)) {
    // Batch mode
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return c.json(
        {
          error: {
            code: 'BAD_REQUEST',
            message: 'Batch request requires a non-empty messages array',
          },
        },
        400,
      );
    }

    const MAX_BATCH_SIZE = 100;
    if (body.messages.length > MAX_BATCH_SIZE) {
      return c.json(
        {
          error: {
            code: 'BAD_REQUEST',
            message: `Batch size exceeds maximum of ${MAX_BATCH_SIZE}`,
          },
        },
        400,
      );
    }

    const results: McpEvaluateResultWithId[] = [];

    for (const msg of body.messages) {
      if (!msg.messageId || typeof msg.messageId !== 'string') {
        return c.json(
          {
            error: {
              code: 'BAD_REQUEST',
              message: 'Each batch message must have a messageId',
            },
          },
          400,
        );
      }

      if (!validateContentArray(msg.content)) {
        return c.json(
          {
            error: {
              code: 'BAD_REQUEST',
              message: `Invalid content array for message ${msg.messageId}`,
            },
          },
          400,
        );
      }

      const {
        answer: evalResult,
        level,
        auditLogId,
      } = await evaluateSingle(msg.content, {
        agentId: body.agentId,
        direction: body.direction,
        bindings,
        scope: evaluationScope(msg.context),
        toolName: evaluationToolName(msg.context),
        identity,
        correlationId,
        delegationToken,
        config,
        sessionServices,
        origin,
      });

      reportTraffic(
        bearerToken,
        body.agentId,
        body.direction,
        reportedResult(evalResult, sendPreview),
        body.platform,
        msg.context,
        trafficPreview(msg.content, level, sendPreview),
        undefined,
        auditLogId,
      );

      results.push({
        messageId: msg.messageId,
        ...evalResult,
      });
    }

    return c.json({ results });
  }

  // Single mode
  if (!validateContentArray(body.content)) {
    return c.json(
      {
        error: {
          code: 'BAD_REQUEST',
          message: 'Missing or invalid content array',
        },
      },
      400,
    );
  }

  // Only trust server-sourced MCP annotations (`readOnlyHint`) when the
  // Verifier cryptographically authenticated a trusted MCP Guard proxy
  // (`trustedMcpProvenance`). Strip constraint-relaxing fields (`readOnly`,
  // `humanApproved`) from caller-supplied `body.toolMeta` while preserving
  // tightening metadata (`mutating`, `isTransactional`, `transactionUsd`,
  // `isPaidApi`, `apiCostUsd`) (#2844).
  const sanitizedToolMeta: ToolActionMetadata | undefined = body.toolMeta
    ? {
        ...(body.toolMeta.mutating === true ? { mutating: true } : {}),
        ...(body.toolMeta.isTransactional === true
          ? { isTransactional: true }
          : {}),
        ...(typeof body.toolMeta.transactionUsd === 'number'
          ? { transactionUsd: body.toolMeta.transactionUsd }
          : {}),
        ...(body.toolMeta.isPaidApi === true ? { isPaidApi: true } : {}),
        ...(typeof body.toolMeta.apiCostUsd === 'number'
          ? { apiCostUsd: body.toolMeta.apiCostUsd }
          : {}),
      }
    : undefined;

  const isTrustedReadOnlyHint =
    trustedMcpProvenance &&
    body.annotations?.readOnlyHint === true &&
    body.annotations?.destructiveHint !== true &&
    sanitizedToolMeta?.mutating !== true;

  const derivedToolMeta: ToolActionMetadata | undefined =
    sanitizedToolMeta || body.annotations
      ? {
          ...(sanitizedToolMeta ?? {}),
          ...(body.annotations?.destructiveHint === true
            ? { mutating: true }
            : {}),
          ...(isTrustedReadOnlyHint ? { readOnly: true } : {}),
        }
      : undefined;

  const {
    answer: evalResult,
    level,
    auditLogId,
  } = await evaluateSingle(body.content, {
    agentId: body.agentId,
    direction: body.direction,
    bindings,
    scope: evaluationScope(body.context, body.tool),
    toolName: evaluationToolName(body.context, body.tool),
    identity,
    correlationId,
    delegationToken,
    toolMeta: derivedToolMeta,
    config,
    sessionServices,
    origin,
    trustedMcpProvenance,
    // The SDK's call is structured even when it has no arguments, so a
    // tool called with none commits what /v1/tools/check did.
    ...(origin === 'sdk' || 'params' in body || 'result' in body
      ? { toolCall: { params: body.params, result: body.result } }
      : {}),
  });

  reportTraffic(
    bearerToken,
    body.agentId,
    body.direction,
    reportedResult(evalResult, sendPreview),
    body.platform,
    body.context,
    trafficPreview(body.content, level, sendPreview),
    typeof body.tool === 'string' ? body.tool : undefined,
    auditLogId,
  );

  return c.json(evalResult);
}

// ── Approved tools (POST /v1/mcp/tools) ──────────────────────────────

const MAX_TOOL_NAMES = 500;
const MAX_TOOL_NAME_LENGTH = 200;

export function nameOnlyToolBindings(
  bindings: ResolvedPolicyBinding[],
): ResolvedPolicyBinding[] {
  return filterByScope(bindings, 'tools')
    .filter((b) => b.policyType === 'action-allowlist')
    .map((b) => ({
      ...b,
      config: { ...(b.config ?? {}), actionConstraints: {} },
    }));
}

/**
 * Which of these tool names the agent's approved-tools policies let it call.
 *
 * An approved-tools policy is an `action-allowlist` binding on the outbound
 * tool leg. A name is withheld only when those bindings, run through the same
 * engine and response-level mapping a call goes through, would block a call
 * by that name. Parameter rules are left out: they depend on a call's
 * arguments, and every call is still checked on `/v1/mcp/evaluate` when it is
 * made. So this never shows a tool a call couldn't use, and never hides one a
 * flag-only (monitoring) allowlist would let through.
 */
export async function allowedToolNames(
  agentId: string,
  names: string[],
  bindings: ResolvedPolicyBinding[],
  identity?: NormalizedIdentityClaims[],
): Promise<string[]> {
  const allowlists = nameOnlyToolBindings(bindings);
  if (allowlists.length === 0) return names;

  const allowed: string[] = [];
  for (const name of names) {
    const checks = await evaluatePolicies(allowlists, '', {
      agentId,
      direction: 'outbound',
      toolName: name,
      toolParams: {},
      identity,
    });
    const verdict = mapResponseLevel(
      resolveResponseLevel(checks.map((check) => check.responseLevel)),
    );
    if (verdict !== 'block') allowed.push(name);
  }
  return allowed;
}

/**
 * POST /v1/mcp/tools
 *
 * Body `{ agentId, tools: string[] }`, answer `{ allowed: string[] }`: the
 * names an MCP Guard may show its client. Same auth as `/v1/mcp/evaluate`.
 */
export async function handleMcpTools(c: Context): Promise<Response> {
  const authResult = await validateAuth(c);
  if (!authResult.valid) {
    return c.json(
      { error: { code: 'INVALID_TOKEN', message: authResult.error } },
      authResult.status as 401,
    );
  }

  let body: { agentId?: unknown; tools?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { error: { code: 'BAD_REQUEST', message: 'Invalid JSON body' } },
      400,
    );
  }

  if (typeof body.agentId !== 'string' || !body.agentId) {
    return c.json(
      { error: { code: 'BAD_REQUEST', message: 'Missing or invalid agentId' } },
      400,
    );
  }
  if (authResult.claims && authResult.claims.agentId !== body.agentId) {
    return c.json(
      { error: { code: 'FORBIDDEN', message: 'agentId does not match token' } },
      403,
    );
  }
  const tools = body.tools;
  if (
    !Array.isArray(tools) ||
    tools.length > MAX_TOOL_NAMES ||
    !tools.every(
      (name) =>
        typeof name === 'string' &&
        name.length > 0 &&
        name.length <= MAX_TOOL_NAME_LENGTH,
    )
  ) {
    return c.json(
      {
        error: {
          code: 'BAD_REQUEST',
          message: `tools must be an array of at most ${MAX_TOOL_NAMES} non-empty names`,
        },
      },
      400,
    );
  }

  const { bindings, identity, error } = await resolveBindings(
    body.agentId,
    'outbound',
  );
  if (error) {
    return c.json(
      { error: { code: 'BINDINGS_UNAVAILABLE', message: error } },
      503,
    );
  }

  const names = [...new Set(tools as string[])];
  const allowed = await allowedToolNames(
    body.agentId,
    names,
    bindings,
    identity,
  );
  return c.json({ allowed });
}
