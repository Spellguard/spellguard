// SPDX-License-Identifier: Apache-2.0

/**
 * Remote MCP Guard inspection on the Verifier, protocol `guard-inspection/1`.
 *
 * The management Worker sends the exact bytes Guard is about to send to an
 * MCP server or deliver to a host, or a server's changed descriptors, with
 * the facts they are bound to. This judges them under the organization's
 * current policies, and Spellguard's descriptor scanner for descriptors, and
 * answers a verdict that names every bound fact, the digest of the bytes it
 * judged, the policy and scanner revisions and an expiry. The signing
 * middleware signs every answer, refusals included.
 *
 * Nothing from the payload leaves here: no detection message, matched text,
 * redaction or preview goes into the verdict, a log or an error.
 */

import {
  GUARD_INSPECTION_CANDIDATE_TTL_MS,
  GUARD_INSPECTION_MAX_COMBINED_FORM_BYTES,
  GUARD_INSPECTION_MAX_FINDINGS,
  GUARD_INSPECTION_MAX_MESSAGE_BYTES,
  GUARD_INSPECTION_MESSAGE_TTL_MS,
  GUARD_INSPECTION_PROTOCOL,
  GUARD_INSPECTION_PROTOCOLS,
  GUARD_INSPECTION_REVISION_TTL_MS,
  type GuardInspectionCandidateEnvelope,
  type GuardInspectionCandidateVerdict,
  type GuardInspectionDecision,
  type GuardInspectionEnvelope,
  type GuardInspectionFinding,
  type GuardInspectionMessageEnvelope,
  type GuardInspectionMessageVerdict,
  type GuardInspectionRefusal,
  type GuardInspectionRefusalCode,
  type GuardInspectionRevision,
  decodeGuardInspectionBody,
  guardInspectionPartsDigest,
  guardInspectionProtocolOf,
  guardPolicyRevision,
  isGuardInspectionEnvelope,
  isGuardInspectionRule,
  sha256Hex,
} from '@spellguard/ctls';
import type { Context } from 'hono';
import { getCurrentAgentPolicies } from '../management/policy-cache';
import { mapResponseLevel, resolveResponseLevel } from './effect-handlers';
import {
  GUARD_INSPECTION_WINDOW,
  GUARD_SCANNER_REVISION,
  descriptorScanSteps,
  inspectionWindows,
} from './guard-descriptor-scanner';
import { guardCandidateAdmission } from './guard-inspection-admission';
import {
  GUARD_CANDIDATE_BUDGET_MS,
  GUARD_MESSAGE_BUDGET_MS,
  type InspectionBudget,
  InspectionBudgetSpent,
  inspectionBudget,
  runSteps,
} from './guard-inspection-budget';
import { inspectionText } from './guard-inspection-text';
import { getRecentToolCalls, recordToolCall } from './message-buffer';
import { evaluatePolicies, filterByScope } from './policy-evaluator';
import type {
  ResolvedPolicyBinding,
  ResolvedPolicyConfig,
} from './policy-evaluator-types';

/**
 * Policy types that judge content alone. A descriptor is judged only by
 * these: name allowlists are access, which Guard's permissions decide, and
 * rate, sequence and session policies would count descriptors as calls.
 */
const DESCRIPTOR_POLICY_TYPES: ReadonlySet<string> = new Set([
  'keyword',
  'regex',
  'contains',
  'injection',
  'secrets',
  'url',
  'toxicity',
  'nsfw-blocker',
  'topic-boundary',
  'exfiltration',
  'phi-guardian',
  'privilege-escalation',
  'self-harm-prevention',
  'path-traversal',
  'argument-injection',
  'sandbox-escape',
  'ssrf',
  'query-injection',
  'input-injection-scan',
  'memory-injection-scan',
  'network-injection-scan',
  'output-risk-scan',
  'code',
  'external',
  'dsl',
]);

/**
 * Content policies that run once on the whole text, not window by window:
 * an external engine is a network call per evaluation, and its cost on the
 * Verifier is sending the text.
 */
const WHOLE_TEXT_POLICY_TYPES: ReadonlySet<string> = new Set(['external']);

const ENGINE_FAILURES: ReadonlySet<string> = new Set([
  'engine-error',
  'engine-missing',
  'external-error',
]);

type Policies = ResolvedPolicyConfig & { organizationId: string };

class Unavailable extends Error {}
class PayloadInvalid extends Error {}

function refusal(
  c: Context,
  status: 400 | 503,
  requestHash: string,
  error: GuardInspectionRefusalCode,
  supported?: readonly string[],
): Response {
  const body: GuardInspectionRefusal = {
    protocol: GUARD_INSPECTION_PROTOCOL,
    requestHash,
    error,
    ...(supported ? { supported: [...supported] } : {}),
  };
  return c.json(body, status);
}

function parseJson(bytes: Uint8Array): unknown {
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The engines' decision over a set of bindings, or throws when they can't give one. */
async function decide(
  bindings: ResolvedPolicyBinding[],
  content: string,
  options: Parameters<typeof evaluatePolicies>[2],
): Promise<{ decision: GuardInspectionDecision; rule?: string }> {
  const checks = await evaluatePolicies(
    bindings.map((binding) => ({
      ...binding,
      failBehavior: 'block',
      // Guard can only enforce a redaction by withholding the bytes.
      effect: binding.effect === 'redact' ? 'block' : binding.effect,
    })),
    content,
    { ...options, requireExternalDecision: true },
  );
  if (
    checks.some((check) =>
      check.detections.some((detection) => ENGINE_FAILURES.has(detection.type)),
    )
  ) {
    throw new Unavailable();
  }
  const level = resolveResponseLevel(
    checks.map((check) => check.responseLevel),
  );
  const decision = level === 'redact' ? 'block' : mapResponseLevel(level);
  const rule =
    decision !== 'allow'
      ? checks.find((check) => check.responseLevel === level)?.policyId
      : undefined;
  return { decision, ...(isGuardInspectionRule(rule) ? { rule } : {}) };
}

type Judged = { decision: GuardInspectionDecision; rule?: string };

const RANK: Record<GuardInspectionDecision, number> = {
  allow: 0,
  flag: 1,
  block: 2,
};

/** The worse of two judgements; the earlier one on a tie. */
function worse<T extends Judged>(a: T, b: T): T {
  return RANK[b.decision] > RANK[a.decision] ? b : a;
}

/**
 * Judge text under content policies in the scanner's windows, one window
 * per budget step, and under the rest once, on the whole text. Upstream
 * text reaches engines with patterns that cost more than linear time
 * (#1849, #2421): a window bounds one call's cost, the budget the total.
 * Tool parameters go with the first window only, so they are judged once.
 */
async function judgeText(
  bindings: ResolvedPolicyBinding[],
  text: string,
  options: Parameters<typeof evaluatePolicies>[2],
  budget: InspectionBudget,
): Promise<Judged> {
  const windowed = bindings.filter(
    (binding) =>
      DESCRIPTOR_POLICY_TYPES.has(binding.policyType) &&
      !WHOLE_TEXT_POLICY_TYPES.has(binding.policyType),
  );
  const whole = bindings.filter((binding) => !windowed.includes(binding));
  let judged: Judged = { decision: 'allow' };
  if (windowed.length > 0) {
    const { toolParams, ...rest } = options ?? {};
    let first = true;
    for (const window of inspectionWindows(text)) {
      const windowOptions =
        first && toolParams ? { ...rest, toolParams } : rest;
      first = false;
      judged = worse(
        judged,
        await budget.step(
          () => decide(windowed, window, windowOptions),
          window.length,
        ),
      );
      // Nothing outranks a block; the rest of the text can't change it.
      if (judged.decision === 'block') break;
    }
  }
  // Policies that keep state (rates, sequences) count every message, so
  // they run even after a block, as they did on the whole text.
  if (whole.length > 0) {
    judged = worse(
      judged,
      await budget.step(() => decide(whole, text, options), text.length),
    );
  }
  return judged;
}

/** What an operation sends: the arguments' JSON, as the tool guards send it, then any other params. */
function outboundContent(message: Record<string, unknown>): {
  content: string;
  toolParams?: Record<string, unknown>;
} {
  const params = isRecord(message.params) ? message.params : {};
  const { name, arguments: args, uri, ...rest } = params;
  const parts: string[] = [];
  if (typeof uri === 'string') parts.push(uri);
  if (args !== undefined || typeof uri !== 'string') {
    parts.push(JSON.stringify(args ?? {}));
  }
  // Whatever else travels upstream is judged too, including a name or URI
  // that is not the plain string the operation is named by.
  if (name !== undefined && typeof name !== 'string') rest.name = name;
  if (uri !== undefined && typeof uri !== 'string') rest.uri = uri;
  if (Object.keys(rest).length > 0) parts.push(JSON.stringify(rest));
  return {
    content: parts.join('\n'),
    ...(isRecord(args) ? { toolParams: args } : {}),
  };
}

/** What a host reads in a delivered message: its result, error or notification. */
function inboundContent(message: Record<string, unknown>): string {
  if ('result' in message) return inspectionText(message.result);
  if ('error' in message) return inspectionText(message.error);
  if ('params' in message) return inspectionText(message.params);
  return inspectionText(message);
}

async function judgeMessage(
  envelope: GuardInspectionMessageEnvelope,
  payload: unknown,
  policies: Policies,
  budget: InspectionBudget,
): Promise<Judged> {
  // Only a live agent is judged; an unknown status is not live.
  if (policies.agentStatus !== 'active' && policies.agentStatus !== 'flagged') {
    return { decision: 'block', rule: 'agent_status' };
  }
  if (!isRecord(payload)) throw new PayloadInvalid();
  const { caller, operation } = envelope;
  const outbound = operation.direction === 'outbound';
  const bindings = filterByScope(
    outbound ? policies.outbound : policies.inbound,
    'tools',
  );
  const { content, toolParams } = outbound
    ? outboundContent(payload)
    : { content: inboundContent(payload), toolParams: undefined };
  const historyKey = JSON.stringify([
    'guard',
    caller.organizationId,
    caller.agentId,
  ]);
  const verdict = await judgeText(
    bindings,
    content,
    {
      agentId: caller.agentId,
      direction: operation.direction,
      toolName: operation.item.key,
      ...(toolParams ? { toolParams } : {}),
      identity: policies.identityContext,
      correlationId: envelope.correlationId,
      recentMessages: getRecentToolCalls(historyKey),
    },
    budget,
  );
  if (outbound && verdict.decision !== 'block' && bindings.length > 0) {
    // Recent tool activity is transient state for sequence policies.
    recordToolCall(historyKey, operation.item.key, content);
  }
  return verdict;
}

async function judgeCandidate(
  envelope: GuardInspectionCandidateEnvelope,
  payloads: unknown[],
  policies: Policies,
  budget: InspectionBudget,
): Promise<{
  decision: GuardInspectionDecision;
  rule?: string;
  findings: GuardInspectionFinding[];
  truncated: boolean;
}> {
  // Only a live agent is judged; an unknown status is not live.
  if (policies.agentStatus !== 'active' && policies.agentStatus !== 'flagged') {
    return {
      decision: 'block',
      rule: 'agent_status',
      findings: [],
      truncated: false,
    };
  }
  const bindings = filterByScope(policies.inbound, 'tools').filter((binding) =>
    DESCRIPTOR_POLICY_TYPES.has(binding.policyType),
  );
  const findings: GuardInspectionFinding[] = [];
  let decision: GuardInspectionDecision = 'allow';
  let rule: string | undefined;
  let truncated = false;
  for (let index = 0; index < payloads.length; index++) {
    const payload = payloads[index];
    if (!isRecord(payload)) throw new PayloadInvalid();
    const part = envelope.parts[index];
    const text = await budget.step(() => inspectionText(payload), part?.length);
    // Each scanner step covers the whole text's rules or one window.
    const scanned = await runSteps(
      descriptorScanSteps(text),
      budget,
      Math.min(text.length, GUARD_INSPECTION_WINDOW),
    );
    const judged =
      bindings.length > 0
        ? await judgeText(
            bindings,
            text,
            {
              agentId: envelope.key.agentId,
              direction: 'inbound',
              ...(part?.key !== undefined ? { toolName: part.key } : {}),
              identity: policies.identityContext,
              correlationId: envelope.correlationId,
            },
            budget,
          )
        : { decision: 'allow' as const };
    // The policy's rule names a tie: an organization's own policy outranks
    // the scanner's flag.
    const worst = worse<Judged>(judged, scanned);
    if (worst.decision === 'allow') continue;
    const partRule = worst.rule ?? 'unnamed_rule';
    if (findings.length < GUARD_INSPECTION_MAX_FINDINGS) {
      findings.push({ part: index, decision: worst.decision, rule: partRule });
    } else {
      truncated = true;
    }
    if (RANK[worst.decision] > RANK[decision]) {
      decision = worst.decision;
      rule = partRule;
    }
  }
  return {
    decision,
    ...(rule ? { rule } : {}),
    findings,
    truncated,
  };
}

/**
 * Answer one Guard inspection request. `body` is the exact request body the
 * management token authorized; `requestHash` is its SHA-256.
 */
export async function handleGuardInspection(
  c: Context,
  body: Uint8Array,
  requestHash: string,
): Promise<Response> {
  const decoded = decodeGuardInspectionBody(body);
  if (!decoded.ok) return refusal(c, 400, requestHash, 'invalid_request');
  const protocol = guardInspectionProtocolOf(decoded.envelope);
  if (protocol === null || !GUARD_INSPECTION_PROTOCOLS.includes(protocol)) {
    return refusal(
      c,
      400,
      requestHash,
      'unsupported_protocol',
      GUARD_INSPECTION_PROTOCOLS,
    );
  }
  if (!isGuardInspectionEnvelope(decoded.envelope)) {
    return refusal(c, 400, requestHash, 'invalid_request');
  }
  const envelope: GuardInspectionEnvelope = decoded.envelope;
  const { parts } = decoded;

  // Which scanner this Verifier runs: nothing to judge, no policies read.
  if (envelope.kind === 'revision') {
    const issuedAt = Date.now();
    const answer: GuardInspectionRevision = {
      protocol: GUARD_INSPECTION_PROTOCOL,
      kind: 'revision',
      requestHash,
      correlationId: envelope.correlationId,
      scannerRevision: GUARD_SCANNER_REVISION,
      issuedAt,
      expiresAt: issuedAt + GUARD_INSPECTION_REVISION_TTL_MS,
    };
    return c.json(answer);
  }

  // A candidate is judged only in a slot. One more than its organization or
  // this Verifier admits is refused at once, before its parts' digests are
  // checked, its parts are parsed or any policy is read, and the slot goes
  // back however the request ends. Messages are never counted.
  if (envelope.kind === 'candidate') {
    const admission = guardCandidateAdmission.admit(
      envelope.key.organizationId,
    );
    if (admission === null) {
      return refusal(c, 503, requestHash, 'evaluation_busy');
    }
    try {
      return await answer(c, envelope, parts, requestHash);
    } finally {
      admission.release();
    }
  }
  return answer(c, envelope, parts, requestHash);
}

/** Check the parts, read the agent's policies and judge: a verdict or a refusal. */
async function answer(
  c: Context,
  envelope: GuardInspectionMessageEnvelope | GuardInspectionCandidateEnvelope,
  parts: Uint8Array[],
  requestHash: string,
): Promise<Response> {
  // Every part is exactly the bytes the envelope describes.
  let total = 0;
  for (let index = 0; index < parts.length; index++) {
    const bytes = parts[index] as Uint8Array;
    total += bytes.byteLength;
    if (sha256Hex(bytes) !== envelope.parts[index]?.digest) {
      return refusal(c, 400, requestHash, 'invalid_request');
    }
  }
  // A candidate of either form: a listing is at most the cap, and its
  // combined form at most what the builder adds to it.
  if (
    total >
    (envelope.kind === 'message'
      ? GUARD_INSPECTION_MAX_MESSAGE_BYTES
      : GUARD_INSPECTION_MAX_COMBINED_FORM_BYTES)
  ) {
    return refusal(c, 400, requestHash, 'invalid_request');
  }

  const organizationId =
    envelope.kind === 'message'
      ? envelope.caller.organizationId
      : envelope.key.organizationId;
  const agentId =
    envelope.kind === 'message'
      ? envelope.caller.agentId
      : envelope.key.agentId;

  let payloads: unknown[];
  try {
    payloads = parts.map(parseJson);
  } catch {
    return refusal(c, 400, requestHash, 'payload_invalid');
  }

  // The agent's current policies, never a cached copy, from its own org.
  const policies = await getCurrentAgentPolicies(
    agentId,
    c.req.raw.signal,
  ).catch(() => null);
  if (
    !policies ||
    policies.organizationId !== organizationId ||
    !Array.isArray(policies.inbound) ||
    !Array.isArray(policies.outbound)
  ) {
    return refusal(c, 503, requestHash, 'policy_unavailable');
  }
  const scoped = policies as Policies;
  const policyRevision = guardPolicyRevision(scoped);
  const digests = envelope.parts.map((part) => part.digest);
  const partsDigest = guardInspectionPartsDigest(digests);

  // Measured work, stopped between steps once spent or abandoned.
  const budget = inspectionBudget(
    envelope.kind === 'message'
      ? GUARD_MESSAGE_BUDGET_MS
      : GUARD_CANDIDATE_BUDGET_MS,
    c.req.raw.signal,
    { kind: envelope.kind },
  );
  try {
    if (envelope.kind === 'message') {
      const verdict = await judgeMessage(envelope, payloads[0], scoped, budget);
      budget.check();
      const issuedAt = Date.now();
      const answer: GuardInspectionMessageVerdict = {
        protocol: GUARD_INSPECTION_PROTOCOL,
        requestHash,
        correlationId: envelope.correlationId,
        kind: 'message',
        partsDigest,
        digest: digests[0] as string,
        caller: envelope.caller,
        operation: envelope.operation,
        upstream: envelope.upstream,
        protocolRevision: envelope.protocolRevision,
        publication: envelope.publication,
        decision: verdict.decision,
        ...(verdict.rule ? { rule: verdict.rule } : {}),
        policyRevision,
        scannerRevision: GUARD_SCANNER_REVISION,
        issuedAt,
        expiresAt: issuedAt + GUARD_INSPECTION_MESSAGE_TTL_MS,
      };
      return c.json(answer);
    }
    const verdict = await judgeCandidate(envelope, payloads, scoped, budget);
    budget.check();
    const issuedAt = Date.now();
    const answer: GuardInspectionCandidateVerdict = {
      protocol: GUARD_INSPECTION_PROTOCOL,
      requestHash,
      correlationId: envelope.correlationId,
      kind: 'candidate',
      partsDigest,
      key: envelope.key,
      candidate: envelope.candidate,
      findings: verdict.findings,
      ...(verdict.truncated ? { findingsTruncated: true as const } : {}),
      decision: verdict.decision,
      ...(verdict.rule ? { rule: verdict.rule } : {}),
      policyRevision,
      scannerRevision: GUARD_SCANNER_REVISION,
      issuedAt,
      expiresAt: issuedAt + GUARD_INSPECTION_CANDIDATE_TTL_MS,
    };
    return c.json(answer);
  } catch (error) {
    if (error instanceof PayloadInvalid) {
      return refusal(c, 400, requestHash, 'payload_invalid');
    }
    // The content's cost: the budget is spent, or the requester stopped
    // waiting (an engine call cut short by that is no engine failure).
    if (error instanceof InspectionBudgetSpent || c.req.raw.signal.aborted) {
      return refusal(c, 503, requestHash, 'evaluation_unavailable');
    }
    // Not the content's: an engine failed, or this Verifier did.
    return refusal(c, 503, requestHash, 'evaluation_failed');
  }
}
