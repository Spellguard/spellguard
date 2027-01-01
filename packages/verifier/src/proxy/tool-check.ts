// SPDX-License-Identifier: Apache-2.0

/**
 * One tool check, whoever asks for it.
 *
 * A tool call is checked twice: its arguments before it runs (`input`) and its
 * result before the agent reads it (`output`). MCP Guard's route,
 * `POST /v1/mcp/evaluate` with a tool named, is the one route for it: the MCP
 * guards (MCP Guard in front of an MCP server, and the OpenClaw plugin's tool
 * guard) and the SDK's tool wrappers all call it, with a management token, and
 * the answer is signed. An SDK without a management token, and SDK versions
 * from before it moved, still call `POST /v1/tools/check`. Both routes run this
 * function, so a call is judged the same way, joins its conversation's session
 * the same way, can quarantine its agent the same way, and leaves the same
 * tamper-evident audit row (`event_type` `tool-check`), with the call's content
 * in the encrypted archive as a message's is (#2444), whichever route it came
 * through, and both answer with `toolCheckAnswer`.
 */

import type { AuditCommitment } from '@spellguard/amp';
import { reportBilateralEvent } from '../management/reporter';
import { judgesOutputs, toolCallOutput } from '../session/agent-output';
import { deniedLabel, recordParts } from '../session/recording';
import { type SessionServices, openAgentSession } from '../session/runtime';
import { archiveLegContent } from './archive-seal';
import {
  OPAQUE_UPSTREAM_DENY_MESSAGE,
  type ToolActionMetadata,
  buildCrossOrgAncestorAuditCommitment,
  buildDelegationAuditMetadata,
  buildDelegationConstraintDenyCheck,
  buildOpaqueUpstreamPolicyDenyCheck,
  delegationSpendKey,
  evaluateDelegationToolAction,
  evaluateTransitiveAncestorPolicies,
  reconcileDelegationSpend,
  resolveActiveDelegation,
  sanitizeCrossOrgAuditChecks,
  tryReserveDelegationSpend,
} from './delegation';
import {
  type ResponseLevel,
  handleQuarantine,
  resolveResponseLevel,
  shouldQuarantineFromChecks,
} from './effect-handlers';
import {
  type PolicyCheckResult,
  evaluateToolCallPolicies,
  filterByScope,
} from './policy-evaluator';
import type { ResolvedPolicyConfig } from './policy-evaluator-types';
import { buildQuarantineReason } from './policy-helpers';

/**
 * The route a check came through, as its audit row records it: `sdk` for
 * `/v1/tools/check`, `mcp` for `/v1/mcp/evaluate`. An `mcp` check also has a
 * traffic record (`platform_traffic`, through management's report-traffic),
 * which carries the call's preview; the agent's timeline shows that record
 * rather than this row.
 */
export type ToolCheckRoute = 'sdk' | 'mcp';

/**
 * Who made the call: the SDK's tool wrappers (`sdk`), or an MCP guard
 * (`mcp`). The agent-conduct engine matches on it (channel `sdk-tool` or
 * `mcp`), whichever route the check came through.
 */
export type ToolCallOrigin = 'sdk' | 'mcp';

export interface ToolCheckRequest {
  agentId: string;
  phase: 'input' | 'output';
  toolName: string;
  /** The call's arguments. */
  params?: unknown;
  /** The tool's result, on the output check. */
  result?: unknown;
  /** The conversation the call belongs to, already validated. */
  correlationId?: string;
  /** Optional Verifier-signed delegation token propagated by the caller (#2811). */
  delegationToken?: string;
  /** Optional action capability/cost metadata for Phase-3 delegation caps (#2813). */
  toolMeta?: ToolActionMetadata;
  /** The agent's policies, which the caller has already fetched. */
  agentPolicies: ResolvedPolicyConfig;
  via: ToolCheckRoute;
  origin: ToolCallOrigin;
  /**
   * True ONLY when the Verifier cryptographically authenticated that the
   * request came from a trusted MCP Guard proxy outside the acting agent's
   * trust boundary (never derived solely from caller-supplied body fields).
   */
  trustedMcpProvenance?: boolean;
}

export interface ToolCheckOutcome {
  /** Whether any tool-scoped policy ran. With none, the call is allowed. */
  evaluated: boolean;
  policyChecks: PolicyCheckResult[];
  responseLevel: ResponseLevel;
  /** The id of the check's audit row, which opens to the call's content. */
  auditLogId: string;
  /** Explicit error message when blocked by delegation constraint or opaque cross-org policy. */
  blockMessage?: string;
}

/**
 * The checked invocation, as the policies read it and as the audit row
 * commits to it. The fleet's tool runs and the Demo page reproduce this
 * hash for an input check (tests/unit/verifier/tool-check-hash-parity.test.ts),
 * so its shape is fixed.
 */
export function toolCheckPayload(
  toolName: string,
  phase: 'input' | 'output',
  params: unknown,
  result: unknown,
): string {
  return JSON.stringify({ toolName, phase, params, result });
}

export async function checkToolCall(
  request: ToolCheckRequest,
  sessionServices: SessionServices,
): Promise<ToolCheckOutcome> {
  const { agentId, phase, toolName, params, result, correlationId } = request;
  const { agentPolicies } = request;

  const direction = phase === 'input' ? 'outbound' : 'inbound';
  const bindings =
    direction === 'outbound' ? agentPolicies.outbound : agentPolicies.inbound;
  const filtered = filterByScope(bindings, 'tools');

  // Policies run only when there are tool-scoped bindings, but the audit row
  // below is always written: the dashboard draws tool nodes from tool-check
  // rows, so a tool with no policies bound still leaves a trace. With no
  // policy checks the level is `allow`, and the row says the tool was called
  // without implying a decision.
  const toolPayload = toolCheckPayload(toolName, phase, params, result);

  // Resolve any active delegation (explicit Verifier-signed token + Verifier-side
  // `(correlationId, agentId)` cache). Fails closed on tampered/expired tokens (#2811).
  const activeDelRes = await resolveActiveDelegation({
    actingAgentId: agentId,
    actingOrgId: agentPolicies.organizationId,
    correlationId,
    explicitToken: request.delegationToken,
  });
  if (!activeDelRes.ok) {
    const messageId = `tool_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`;
    const commitment: AuditCommitment = {
      messageId,
      hash: '',
      sender: agentId,
      recipient: agentId,
      timestamp: Date.now(),
      attestationLevel: 'bilateral',
      ...(correlationId ? { correlationId } : {}),
    };
    archiveLegContent(commitment, agentId, toolPayload, direction);
    const auditLogId = reportBilateralEvent(
      commitment,
      'block',
      [],
      direction,
      agentId,
      'tool-check',
      {
        toolName,
        phase,
        delegationError: activeDelRes.error,
        ...(request.via === 'mcp' ? { via: 'mcp' } : {}),
      },
    );
    return {
      evaluated: true,
      policyChecks: [],
      responseLevel: 'block',
      auditLogId,
      blockMessage: activeDelRes.error,
    };
  }
  const activeDelegation = activeDelRes.delegation;

  // Phase 3: Enforce action-mapped delegation constraints (`readOnly`,
  // `requireHumanApproval`, `maxTransactionUsd`, `maxApiSpendUsd`) on input (#2813).
  // Require Verifier-authenticated MCP proxy provenance (`trustedMcpProvenance`)
  // so a delegated agent holding its own Bearer token cannot self-attest
  // `readOnly` or `humanApproved` by forging `platform`/`annotations` (#2844).
  const actionDecision =
    phase === 'input'
      ? evaluateDelegationToolAction({
          activeDelegation,
          actingOrgId: agentPolicies.organizationId,
          toolName,
          toolMeta: request.toolMeta,
          trustedMetadata:
            request.trustedMcpProvenance === true &&
            request.via === 'mcp' &&
            request.origin === 'mcp',
        })
      : { allowed: true };

  // The agent's session ledger for this conversation, when there is one to
  // read (a store, a correlation id, and a session policy bound).
  const session = await openAgentSession(
    sessionServices,
    agentId,
    correlationId,
    agentPolicies,
  );

  // The call is the agent's output at its input phase: agent-conduct judges
  // it (internal design notes). Its result is a source, not
  // an output.
  const output =
    phase === 'input' && judgesOutputs(filtered)
      ? toolCallOutput(toolName, params, {
          channel: request.origin === 'mcp' ? 'mcp' : 'sdk-tool',
          leg: request.via === 'mcp' ? '/v1/mcp/evaluate' : '/v1/tools/check',
        })
      : undefined;

  const toolParamsObj =
    params !== null && typeof params === 'object' && !Array.isArray(params)
      ? (params as Record<string, unknown>)
      : undefined;

  const ownPolicyChecks =
    filtered.length === 0
      ? []
      : await evaluateToolCallPolicies(filtered, toolPayload, {
          agentId,
          direction,
          toolName,
          toolParams: toolParamsObj,
          agentStatus: agentPolicies.agentStatus,
          identity: agentPolicies.identityContext,
          correlationId,
          session,
          decisionModel: sessionServices.decisionModel,
          ...(output ? { output } : {}),
        });

  // Evaluate transitive ancestor tool/content policies (same-org full union +
  // cross-org schema-independent content policies with opaque denials) (#2811, #2812).
  const transitiveResult = await evaluateTransitiveAncestorPolicies({
    activeDelegation,
    actingAgentId: agentId,
    actingOrgId: agentPolicies.organizationId,
    leg: 'tools',
    direction,
    content: toolPayload,
    toolName,
    toolParams: toolParamsObj,
    correlationId,
  });

  const policyChecks: PolicyCheckResult[] = [
    ...ownPolicyChecks,
    ...transitiveResult.sameOrgChecks,
  ];

  const baseResponseLevel = resolveResponseLevel(
    policyChecks.map((c) => c.responseLevel),
  );
  // Inherited cross-org redaction cannot safely strip tool payloads in-place
  // without leaking upstream policy details or passing unredacted data through,
  // so fail closed with the opaque cross-org denial.
  const crossOrgRedactBlocked =
    !transitiveResult.denied &&
    transitiveResult.crossOrgRedactChecks.length > 0;
  let delegationBlocked =
    !actionDecision.allowed || transitiveResult.denied || crossOrgRedactBlocked;
  let responseLevel: ResponseLevel = delegationBlocked
    ? 'block'
    : baseResponseLevel;
  let blockMessage = !actionDecision.allowed
    ? actionDecision.error
    : transitiveResult.denied
      ? transitiveResult.error
      : crossOrgRedactBlocked
        ? OPAQUE_UPSTREAM_DENY_MESSAGE
        : undefined;

  // Atomically check and reserve cumulative transaction / API spend AFTER all
  // async policy checks succeed so concurrent calls cannot overspend the cap.
  if (
    phase === 'input' &&
    responseLevel !== 'block' &&
    responseLevel !== 'quarantine' &&
    responseLevel !== 'rate_limit' &&
    activeDelegation &&
    actionDecision.spendToRecord
  ) {
    const spendKey = delegationSpendKey(activeDelegation);
    const crossOrg = Boolean(
      activeDelegation.act.some(
        (a) =>
          a.orgId &&
          agentPolicies.organizationId &&
          a.orgId !== agentPolicies.organizationId,
      ),
    );
    const txAmount = actionDecision.spendToRecord.transactionUsd;
    const txCap = activeDelegation.constraints.maxTransactionUsd;
    let txReserved = 0;
    if (txAmount !== undefined && txCap !== undefined) {
      const res = tryReserveDelegationSpend(
        spendKey,
        'transaction',
        txAmount,
        txCap,
      );
      if (!res.ok) {
        delegationBlocked = true;
        responseLevel = 'block';
        blockMessage = crossOrg
          ? OPAQUE_UPSTREAM_DENY_MESSAGE
          : `Blocked by delegation constraint: transaction spend ($${(res.spentUsd + txAmount).toFixed(2)}) exceeds maxTransactionUsd ($${txCap.toFixed(2)})`;
      } else {
        txReserved = txAmount;
      }
    }
    const apiAmount = actionDecision.spendToRecord.apiCostUsd;
    const apiCap = activeDelegation.constraints.maxApiSpendUsd;
    if (!delegationBlocked && apiAmount !== undefined && apiCap !== undefined) {
      const res = tryReserveDelegationSpend(spendKey, 'api', apiAmount, apiCap);
      if (!res.ok) {
        if (txReserved > 0) {
          reconcileDelegationSpend(spendKey, 'transaction', txReserved, 0);
        }
        delegationBlocked = true;
        responseLevel = 'block';
        blockMessage = crossOrg
          ? OPAQUE_UPSTREAM_DENY_MESSAGE
          : `Blocked by delegation constraint: API spend ($${(res.spentUsd + apiAmount).toFixed(2)}) exceeds maxApiSpendUsd ($${apiCap.toFixed(2)})`;
      }
    }
  }

  const evaluated =
    filtered.length > 0 ||
    transitiveResult.sameOrgChecks.length > 0 ||
    transitiveResult.ancestorAuditRecords.length > 0 ||
    delegationBlocked;

  const messageId = `tool_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`;
  const commitment: AuditCommitment = {
    messageId,
    // Set by archiveLegContent: hex SHA-256 of the checked invocation, for the
    // same reason the admin-evaluate commitment is one (management stores
    // `message_hash` via `Buffer.from(hash, 'hex')`, and the old
    // `toolcheck_<id>` literal decoded to a zero-length buffer); for a sealed
    // organization a keyed commitment instead, so tool arguments can't be
    // guessed from the row.
    hash: '',
    sender: agentId,
    recipient: agentId,
    timestamp: Date.now(),
    attestationLevel: 'bilateral',
    ...(correlationId ? { correlationId } : {}),
  };
  archiveLegContent(commitment, agentId, toolPayload, direction);

  // Record the call in the agent's session after its verdict. A denied call
  // is recorded too, marked in its label, so the ledger shows the attempt
  // (unlike the tool-call history, which drops it).
  let sessionStatus: string | undefined;
  if (session) {
    const denied =
      delegationBlocked ||
      policyChecks.some((check) => check.decision === 'deny');
    sessionStatus = await recordParts(session, [
      {
        leg: phase === 'input' ? 'tool:input' : 'tool:output',
        kind: 'json',
        label: denied ? deniedLabel(toolName) : toolName,
        from: {
          agentId,
          ...(agentPolicies.organizationId
            ? { orgId: agentPolicies.organizationId }
            : {}),
        },
        text: JSON.stringify(phase === 'input' ? (params ?? {}) : result) ?? '',
      },
    ]);
  }

  // Record detailed ancestor policy checks strictly in each ancestor's own audit log.
  const crossOrgCommitment = buildCrossOrgAncestorAuditCommitment(commitment);
  const rootAncestorId = activeDelegation?.act[0]?.agentId;
  if (
    !actionDecision.allowed &&
    actionDecision.opaqueCrossOrg &&
    rootAncestorId
  ) {
    const reasonCode =
      actionDecision.reasonCode ?? 'delegation-constraint-denied';
    reportBilateralEvent(
      crossOrgCommitment,
      'block',
      [
        buildDelegationConstraintDenyCheck(
          reasonCode,
          actionDecision.detailedError ??
            actionDecision.error ??
            'Blocked by delegation constraint',
        ),
      ],
      direction,
      rootAncestorId,
      'delegation-policy-check',
      {
        toolName,
        phase,
        ...buildDelegationAuditMetadata(activeDelegation, rootAncestorId),
      },
    );
  }
  for (const rec of transitiveResult.ancestorAuditRecords) {
    reportBilateralEvent(
      rec.crossOrg ? crossOrgCommitment : commitment,
      resolveResponseLevel(rec.checks.map((c) => c.responseLevel)),
      rec.crossOrg ? sanitizeCrossOrgAuditChecks(rec.checks) : rec.checks,
      direction,
      rec.ancestorAgentId,
      'delegation-policy-check',
      {
        toolName,
        phase,
        ...buildDelegationAuditMetadata(activeDelegation, rec.ancestorAgentId),
      },
    );
  }

  const syntheticDownstreamChecks: PolicyCheckResult[] = [];
  if (!actionDecision.allowed) {
    syntheticDownstreamChecks.push(
      buildDelegationConstraintDenyCheck(
        actionDecision.opaqueCrossOrg
          ? 'delegation-policy-denied'
          : (actionDecision.reasonCode ?? 'delegation-constraint-denied'),
        actionDecision.error ?? 'Blocked by delegation constraint',
      ),
    );
  } else if (transitiveResult.denied && transitiveResult.opaqueCrossOrg) {
    syntheticDownstreamChecks.push(buildOpaqueUpstreamPolicyDenyCheck());
  }

  const isOpaqueCrossOrg =
    Boolean(actionDecision.opaqueCrossOrg) || transitiveResult.opaqueCrossOrg;
  const downstreamChecks = [
    ...(transitiveResult.opaqueCrossOrg ? ownPolicyChecks : policyChecks),
    ...syntheticDownstreamChecks,
  ];
  const delegationAuditMeta = buildDelegationAuditMetadata(
    activeDelegation,
    isOpaqueCrossOrg
      ? undefined
      : (transitiveResult.enforcingAncestorId ??
          (!actionDecision.allowed ? rootAncestorId : undefined)),
  );

  const auditLogId = reportBilateralEvent(
    commitment,
    responseLevel,
    downstreamChecks,
    direction,
    agentId,
    'tool-check',
    {
      toolName,
      phase,
      // Only the MCP route is named: a row without `via` is the SDK's, as
      // was every tool-check row written before the MCP route had one.
      ...(request.via === 'mcp' ? { via: 'mcp' } : {}),
      ...(sessionStatus ? { session: sessionStatus } : {}),
      ...(delegationAuditMeta ?? {}),
    },
  );

  // Quarantine whenever any check asks for it, even when a higher-priority
  // block wins the call's disposition (see shouldQuarantineFromChecks).
  if (policyChecks.length > 0 && shouldQuarantineFromChecks(policyChecks)) {
    // The policy names and detection types only, as on every other path: a
    // detection's message can quote the tool's arguments, and the reason is
    // stored on the agent (`agents.quarantine_reason`).
    await handleQuarantine(
      agentId,
      buildQuarantineReason(policyChecks) || 'Tool policy triggered quarantine',
    );
  }

  return {
    evaluated,
    policyChecks: transitiveResult.opaqueCrossOrg
      ? ownPolicyChecks
      : policyChecks,
    responseLevel,
    auditLogId,
    ...(blockMessage ? { blockMessage } : {}),
  };
}

/**
 * The decision as the SDK's tool wrappers read it, from either route:
 * `effect` is the call's disposition (`redact` too, which MCP's three-valued
 * `result` reads as `flag`), `message` is the denying policy's message, and
 * `retryAfter` says when a rate limit lets the call through. A response level
 * added without a case here fails to compile, and at runtime blocks.
 */
export interface ToolCheckAnswer {
  effect: 'allow' | 'block' | 'redact' | 'flag';
  message?: string;
  retryAfter?: number;
  /** On `redact`: what the call's output becomes. */
  data?: null;
}

export function toolCheckAnswer(outcome: ToolCheckOutcome): ToolCheckAnswer {
  const { evaluated, policyChecks, responseLevel, blockMessage } = outcome;
  // With no tool-scoped policy there is no decision to report.
  if (!evaluated) return { effect: 'allow' };
  switch (responseLevel) {
    case 'block':
    case 'quarantine':
    // #1412: a rate limit is a deny, and a tool call it denies is blocked.
    case 'rate_limit': {
      const message =
        blockMessage ??
        policyChecks.find((c) => c.decision === 'deny')?.detections[0]?.message;
      const retryAfter = policyChecks.find((c) => c.retryAfter)?.retryAfter;
      return {
        effect: 'block',
        message: message || 'Blocked by policy',
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      };
    }
    case 'redact':
      return { effect: 'redact', data: null };
    case 'flag':
      return { effect: 'flag' };
    case 'allow':
      return { effect: 'allow' };
    default: {
      const _exhaustive: never = responseLevel;
      console.warn(
        `[Verifier] Unknown tool-check response level "${_exhaustive as string}" — blocking`,
      );
      return { effect: 'block', message: 'Blocked by policy' };
    }
  }
}
