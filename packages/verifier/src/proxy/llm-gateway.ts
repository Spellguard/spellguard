// SPDX-License-Identifier: Apache-2.0

/**
 * LLM gateway — the third mediation leg.
 *
 * An OpenAI-compatible `POST /v1/chat/completions` that puts the Verifier on the
 * hot path of model inference. It runs request policy (the prompt, as an
 * OUTBOUND check) BEFORE forwarding upstream, relays the caller's own per-agent
 * key verbatim to the provider, then runs response policy (the completion, as an
 * INBOUND check) and WITHHOLDS the completion on a deny.
 *
 * Policies are selected by `filterByScope(bindings, 'llm')`, which applies ONE
 * uniform rule to every leg: a binding governs this leg when it is scoped
 * `'llm'`, scoped `'all'`, **or unscoped** (unscoped ≡ `'all'`). An
 * `'all'`/unscoped binding therefore DOES govern model calls. That is
 * deliberate — #470 rejected the opposite ("all" meaning "all except llm")
 * because it made the word lie, made an org-wide binding silently govern
 * nothing on inference, and made a per-agent `'llm'` binding unexpressible for
 * a policy already bound org-wide. The cost is that enabling the gateway
 * extends every existing unscoped binding onto inference, which is how outage
 * #478 happened; the guards against a repeat are explicit catalog scoping
 * (`tests/policy-catalog/tool-policy-scope-guard.test.ts`) and the operator
 * warning `warnImplicitLlmCoverage` emits here. See
 * internal design notes.
 *
 * That broad rule is the one every agent gets today. Which rule an agent gets
 * is chosen from its policy record, by agent type, through one table, and
 * only for an agent authenticated by its secret; any other caller gets the
 * broad rule (`selectModelTrafficBindings` in `model-traffic-selection.ts`).
 * So the narrower explicit rule can be given to coding-agent frameworks
 * without any request being able to ask for it.
 *
 * Both request modes hand the inbound check a COMPLETE completion:
 *   • non-streaming — coerced to `stream:false`, read as JSON.
 *   • `stream:true` (Phase 3a) — the provider streams, we consume the SSE in
 *     full, evaluate, then replay the provider's own events verbatim. The caller
 *     gets real SSE framing (stock SDKs work) with ZERO token leak; the cost is
 *     TTFT. Streaming also uses an IDLE read watchdog instead of the wall-clock
 *     abort, so a long generation completes while a stalled one still fails.
 *
 * Phase 3b adds the delay-buffer mode (bounded leak, real TTFT) and in-stream
 * abort/redact — see internal design notes.
 *
 * The gateway also speaks Anthropic Messages (`/v1/messages`,
 * `/v1/messages/count_tokens`) and OpenAI Responses (`/v1/responses`), with
 * the shared parsers in `@spellguard/llm-wire-formats`; see the section at the
 * end of this file. `registerLlmGatewayRoutes` mounts all four routes.
 */

import {
  type ContentPart,
  ResponseAssembler,
  type SseFrame,
  type ToolCallWire,
  UnparseableBodyError,
  UnsupportedEncodingError,
  decodeBody,
  frameJson,
  jsonNestingExceeds,
  parseRequest,
  sseFrame,
  unreadRequestText,
  withholdToolCallsInJson,
  withholdToolCallsInStream,
} from '@spellguard/llm-wire-formats';
import type { Context } from 'hono';

import type { DelegationPayload } from '@spellguard/amp';
import { getAgentPolicies } from '../management/policy-cache';
import { reportBilateralEvent } from '../management/reporter';
import { getSpendGate } from '../management/spend-gate-cache';
import {
  enqueueGatewayUsage,
  recordCompletionSeen,
} from '../management/usage-reporter';
import { beginDelivery, endDelivery } from '../recycle-guard';
import { checkAgentSecret, resolveIdentityMode } from './caller-identity';
import { attributeBlock, evaluateParts } from './content-evaluate';
import {
  OPAQUE_UPSTREAM_DENY_MESSAGE,
  buildDelegationAuditMetadata,
  checkDelegationLlmSpend,
  delegationSpendKey,
  estimateLlmActualCostUsd,
  estimateLlmMaxCostUsd,
  evaluateTransitiveAncestorPolicies,
  reconcileDelegationSpend,
  recordDelegationSpend,
  resolveActiveDelegation,
} from './delegation';
import {
  handleQuarantine,
  resolveResponseLevel,
  shouldQuarantineFromChecks,
} from './effect-handlers';
import { makeArchivedCommitment } from './leg-commitment';
import {
  type AgentIdentity,
  selectModelTrafficBindings,
} from './model-traffic-selection';
import { evaluatePolicies } from './policy-evaluator';
import type { PolicyCheckResult } from './policy-evaluator';
import type { ResolvedPolicyBinding } from './policy-evaluator-types';
import {
  STATEFUL_POLICY_TYPES,
  buildQuarantineReason,
  evaluateResponseDisposition,
} from './policy-helpers';
import {
  DEFAULT_BUFFER_CHARS,
  SSE_HEADERS,
  type StreamMode,
  consumeSseCompletion,
  consumeSseFrames,
  relaySseFrames,
  sseReplayStream,
  streamWithPolicy,
  textStream,
} from './sse';

// Moved out so `/v1/content/evaluate` shares them without importing this
// module; re-exported for existing callers.
export {
  type IdentityMode,
  checkAgentSecret,
  identityDecision,
  resolveIdentityMode,
} from './caller-identity';
export { makeArchivedCommitment, makeCommitment } from './leg-commitment';

const UPSTREAM_BASE_URL =
  process.env.SPELLGUARD_LLM_UPSTREAM_BASE_URL ??
  'https://openrouter.ai/api/v1';
const FORWARD_TIMEOUT_MS =
  Number(process.env.SPELLGUARD_LLM_FORWARD_TIMEOUT_MS) || 120_000;

interface OpenAiChatMessage {
  role?: string;
  content?: unknown;
}
interface OpenAiChatRequest {
  model?: string;
  messages?: OpenAiChatMessage[];
  tools?: unknown;
  stream?: boolean;
  [k: string]: unknown;
}
interface OpenAiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  /** OpenRouter-authoritative USD (present when the request opts in). */
  cost?: number;
  cost_details?: unknown;
  // NOTE: at runtime OpenRouter/providers send `null` (not just absent) for
  // these sub-fields — the TS `?` is erased, so treat them as number | null.
  prompt_tokens_details?: { cached_tokens?: number | null };
  completion_tokens_details?: { reasoning_tokens?: number | null };
  [k: string]: unknown;
}
interface OpenAiChatCompletion {
  choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown } }>;
  usage?: OpenAiUsage;
  [k: string]: unknown;
}

/**
 * Coerce a provider token count into a REQUIRED non-negative integer (default 0).
 * Guards the usage-ingest contract: providers return `null` / floats for token
 * fields, which the management route's `z.number().int().nonnegative()` rejects
 * with a 422 (silently re-queuing every flush — caught live on staging
 * 2026-07-19 via /internal/llm-usage-stats).
 */
export const reqCount = (x: unknown): number =>
  typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.trunc(x) : 0;

/**
 * Coerce an OPTIONAL provider token count: a non-negative integer, or `undefined`
 * when absent/null/invalid. NEVER `null` — the route field is `.optional()`
 * (accepts undefined or int, NOT null), and JSON.stringify keeps null but drops
 * undefined.
 */
export const optCount = (x: unknown): number | undefined =>
  typeof x === 'number' && Number.isFinite(x) && x >= 0
    ? Math.trunc(x)
    : undefined;

/** Effects that can WITHHOLD a completion (i.e. that make leak matter). */
const BLOCKING_EFFECTS = new Set(['block', 'quarantine', 'rate_limit']);

/**
 * Choose how a streamed completion is policed (Phase 3b).
 *
 * Safety rule: **zero-leak is the default; live streaming is opt-in.**
 *
 * The opt-in is a single **per-agent** switch (`agents.streaming_posture =
 * 'live'`), not a per-policy flag. Per-policy opt-in was the original design
 * (§5.3) but proved unreachable in practice: a real org carries ~9 blocking
 * org-wide bindings, every one would have to opt in, and a single hold-out
 * reverted the whole agent to zero-leak — so the fast path could never turn on.
 * Whether to accept a bounded leak for latency is an agent-level product
 * judgement anyway. A per-binding `config.streaming:'buffer'` is still honoured
 * as a narrower override for callers that want it.
 *
 * - No blocking inbound binding → `passthrough`. Nothing could ever withhold
 *   this response, so holding tokens back would buy nothing; stream live and
 *   evaluate at the end so advisory flag/redact policies still record.
 * - `tools` present with a blocking binding → `block-first`. Tool-call
 *   arguments stream as PARTIAL JSON and cannot be policed incrementally
 *   (§5.3(b)), so the honest fallback is buffer-and-scan the whole response.
 * - Agent posture `'live'` (or every blocking binding opting in) → `buffer`.
 * - Otherwise → `block-first`.
 */
export function resolveStreamMode(
  inbound: ResolvedPolicyBinding[],
  opts?: { hasTools?: boolean; posture?: string },
): { mode: StreamMode; bufferChars: number } {
  const blocking = inbound.filter((b) => BLOCKING_EFFECTS.has(b.effect));
  if (blocking.length === 0) {
    return { mode: 'passthrough', bufferChars: 0 };
  }
  // Tool calls can't be policed mid-flight, so they beat even an explicit
  // 'live' posture — the agent opted into a bounded leak, not into unpoliced
  // tool arguments.
  if (opts?.hasTools) return { mode: 'block-first', bufferChars: 0 };

  const windows: number[] = [];
  let everyBindingOptedIn = true;
  for (const b of blocking) {
    const cfg = (b.config ?? {}) as Record<string, unknown>;
    if (cfg.streaming !== 'buffer') {
      everyBindingOptedIn = false;
      continue;
    }
    const n = Number(cfg.bufferChars);
    windows.push(Number.isFinite(n) && n > 0 ? n : DEFAULT_BUFFER_CHARS);
  }

  if (opts?.posture === 'live' || everyBindingOptedIn) {
    return {
      mode: 'buffer',
      bufferChars:
        windows.length > 0 ? Math.max(...windows) : DEFAULT_BUFFER_CHARS,
    };
  }
  return { mode: 'block-first', bufferChars: 0 };
}

/**
 * The gateway's identity check, answered in the OpenAI error shape, with
 * whether the agent was authenticated.
 */
async function enforceIdentity(
  c: Context,
  agentId: string,
): Promise<{ response: Response | null; identity: AgentIdentity }> {
  const { rejection, identity } = await checkAgentSecret(
    c,
    agentId,
    resolveIdentityMode(),
    'llm-gateway',
  );
  if (!rejection) return { response: null, identity };
  return {
    response: c.json(
      openAiError(rejection.reason, 'authentication_error'),
      rejection.status,
    ),
    identity,
  };
}

/**
 * Flatten an OpenAI chat request into ONE string for the regex/keyword engines.
 * Multimodal `content` arrays and tool schemas are JSON-stringified so injection
 * / exfiltration payloads hidden in structured parts are still seen.
 *
 * IMPORTANT: deliberately NO `role:` prefix. Prefixing each message with
 * `user:` / `system:` / `assistant:` makes EVERY prompt look like a chat-format
 * (role-marker) injection to the injection engine — a real detector on the 'llm'
 * leg — which then false-positives on all traffic (caught live on staging
 * 2026-07-16). The raw content is what the content-based engines
 * (injection / secrets / toxicity) need; role markers that appear inside the
 * ACTUAL message content are still (correctly) flagged as injection.
 */
export function synthesizePromptContent(body: OpenAiChatRequest): string {
  const parts: string[] = [];
  for (const m of body.messages ?? []) {
    const content =
      typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
    if (content) parts.push(content);
  }
  if (body.tools !== undefined) {
    parts.push(JSON.stringify(body.tools));
  }
  return parts.join('\n');
}

/**
 * Flatten an OpenAI completion into ONE string. The assistant text AND the
 * `tool_calls` arguments (where exfiltration hides) are both included.
 *
 * Typed on the shape it actually reads rather than on `OpenAiChatCompletion`,
 * so the SSE reassembler's `AssembledCompletion` (same `choices[].message`,
 * looser `usage`) can be flattened by the streaming leg too.
 */
export function synthesizeCompletionContent(completion: {
  choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown } }>;
}): string {
  const message = completion.choices?.[0]?.message;
  if (!message) return '';
  const parts: string[] = [];
  if (typeof message.content === 'string') parts.push(message.content);
  else if (message.content != null) parts.push(JSON.stringify(message.content));
  if (message.tool_calls !== undefined) {
    parts.push(JSON.stringify(modelToolCalls(message.tool_calls)));
  }
  return parts.join('\n');
}

/**
 * The tool calls as the model made them: each call without the provider's
 * own bookkeeping, its `id` and its `index`, which the model does not write.
 * Everything else stays, the name and the arguments included. A Gemini call
 * id is `function-call-` and 18 or 19 digits, and one in ten of those passes
 * the credit-card check: pii-detection refused about 2% of the demo fleet's
 * completions for it (#1866).
 */
function modelToolCalls(toolCalls: unknown): unknown {
  if (!Array.isArray(toolCalls)) return toolCalls;
  return toolCalls.map((call) => {
    if (call === null || typeof call !== 'object' || Array.isArray(call)) {
      return call;
    }
    const { id: _id, index: _index, ...made } = call as Record<string, unknown>;
    return made;
  });
}

function openAiError(
  message: string,
  type: string,
  code?: string,
): { error: { message: string; type: string; code?: string } } {
  return { error: { message, type, ...(code ? { code } : {}) } };
}

/**
 * `POST /v1/chat/completions` — the LLM-gateway handler.
 */
export async function handleLlmChatCompletions(c: Context): Promise<Response> {
  // 1. Identity (v1): a first-party header injected by the managed fleet SDK.
  //    NOTE the verifier ALB is PUBLIC on :443, so this header is TRUSTED, not
  //    verified — a caller could present another agent's id to have that agent's
  //    policies applied (bounded: they forward their own key and could bypass the
  //    gateway entirely). Binding the id to the presented key / a channel token
  //    is Phase-2 hardening.
  const agentId = c.req.header('X-Spellguard-Agent-Id');
  if (!agentId) {
    return c.json(
      openAiError('Missing X-Spellguard-Agent-Id', 'authentication_error'),
      401,
    );
  }

  // 1b. BIND the id to a credential. The header above is trusted-not-verified on
  //     a PUBLIC ALB, so verify a companion X-Spellguard-Agent-Secret against the
  //     control plane BEFORE loading this agent's policies (enforce = fail-closed
  //     reject; observe = verify + count, never reject).
  const { response: identityReject, identity } = await enforceIdentity(
    c,
    agentId,
  );
  if (identityReject) return identityReject;

  let reqBody: OpenAiChatRequest;
  try {
    reqBody = await c.req.json();
  } catch {
    return c.json(
      openAiError('Invalid JSON body', 'invalid_request_error'),
      400,
    );
  }

  // 2. Load policies. Fail-closed only when management is configured; pass
  //    through (ungoverned) for local/OSS where MANAGEMENT_URL is unset.
  const cfg = await getAgentPolicies(agentId);
  if (!cfg && process.env.MANAGEMENT_URL) {
    return c.json(openAiError('Policy data unavailable', 'server_error'), 503);
  }

  // Guard the in-flight window so the RSS self-recycle never kills a live
  // (up to 30-120s) generation mid-flight.
  beginDelivery();
  try {
    // 3. PRE-FLIGHT — the prompt leaving the agent is an OUTBOUND check on the
    //    'llm' leg. Denies BEFORE any upstream call, so nothing leaks.
    const promptContent = synthesizePromptContent(reqBody);
    const outboundBindings = selectModelTrafficBindings(
      agentId,
      'outbound',
      cfg,
      identity,
    );
    const outboundChecks: PolicyCheckResult[] = cfg
      ? await evaluatePolicies(outboundBindings, promptContent, {
          agentId,
          direction: 'outbound',
          agentStatus: cfg.agentStatus,
          identity: cfg.identityContext,
        })
      : [];
    const outLevel = resolveResponseLevel(
      outboundChecks.map((x) => x.responseLevel),
    );
    reportBilateralEvent(
      makeArchivedCommitment(agentId, promptContent, 'outbound'),
      outLevel,
      outboundChecks,
      'outbound',
      agentId,
      'llm-completion',
      { model: reqBody.model, appliedPolicies: outboundBindings.length },
    );
    if (shouldQuarantineFromChecks(outboundChecks)) {
      await handleQuarantine(
        agentId,
        buildQuarantineReason(outboundChecks) ||
          'LLM prompt triggered quarantine',
      );
    }
    const outDeny = outboundChecks.find((x) => x.decision === 'deny');
    if (outDeny) {
      // Forward NOTHING upstream. rate_limit → 429, block/quarantine → 403.
      return c.json(
        openAiError(
          `Blocked by policy: ${outDeny.policyName}`,
          'invalid_request_error',
          'spellguard_policy_block',
        ),
        outLevel === 'rate_limit' ? 429 : 403,
      );
    }

    // 3a-ii. TRANSITIVE DELEGATION CHECK (#2811, #2812, #2813) — enforce
    //        ancestor LLM policies and `maxLlmSpendUsd` cap before forwarding.
    const delegationHeader = c.req.header('X-Spellguard-Delegation');
    const correlationHeader = c.req.header('X-Spellguard-Correlation-Id');
    const delRes = await resolveActiveDelegation({
      actingAgentId: agentId,
      actingOrgId: cfg?.organizationId,
      correlationId: correlationHeader || undefined,
      explicitToken: delegationHeader || undefined,
    });
    if (!delRes.ok) {
      return c.json(
        openAiError(
          delRes.error,
          'invalid_request_error',
          'spellguard_delegation_invalid',
        ),
        403,
      );
    }
    const activeDelegation = delRes.delegation;

    let delegationReservedUsd = 0;
    let delegationSpendLedgerKey: string | undefined;
    if (activeDelegation) {
      const llmTransitive = await evaluateTransitiveAncestorPolicies({
        activeDelegation,
        actingAgentId: agentId,
        actingOrgId: cfg?.organizationId,
        leg: 'llm',
        direction: 'outbound',
        content: promptContent,
        correlationId: activeDelegation.correlationId,
      });
      for (const rec of llmTransitive.ancestorAuditRecords) {
        reportBilateralEvent(
          makeArchivedCommitment(agentId, promptContent, 'outbound'),
          resolveResponseLevel(rec.checks.map((x) => x.responseLevel)),
          rec.checks,
          'outbound',
          rec.ancestorAgentId,
          'delegation-policy-check',
          {
            model: reqBody.model,
            ...buildDelegationAuditMetadata(
              activeDelegation,
              rec.ancestorAgentId,
            ),
          },
        );
      }
      if (
        llmTransitive.denied ||
        llmTransitive.crossOrgRedactChecks.length > 0
      ) {
        return c.json(
          openAiError(
            llmTransitive.error ?? OPAQUE_UPSTREAM_DENY_MESSAGE,
            'invalid_request_error',
            'spellguard_policy_block',
          ),
          403,
        );
      }
    }

    // 3b. SPEND GATE — hard 402 before any upstream call when the agent is over
    //     a hard-enforced dollar budget. Run BEFORE acquiring a delegation spend
    //     reservation so a locally rejected 402 never consumes delegation budget.
    if (process.env.MANAGEMENT_URL) {
      const gate = await getSpendGate(agentId);
      if (gate?.over) {
        return c.json(
          openAiError(
            `Spend limit exceeded${gate.window ? ` for the ${gate.window} window` : ''}`,
            'insufficient_quota',
            'spellguard_spend_limit',
          ),
          402,
        );
      }
    }

    if (activeDelegation) {
      const reqRecord = reqBody as Record<string, unknown>;
      const rawMaxTokens =
        typeof reqRecord.max_completion_tokens === 'number'
          ? reqRecord.max_completion_tokens
          : typeof reqRecord.max_tokens === 'number'
            ? reqRecord.max_tokens
            : undefined;
      const estimatedUsd = estimateLlmMaxCostUsd({
        model: reqBody.model,
        promptChars: promptContent.length,
        maxOutputTokens: rawMaxTokens,
      });
      const delSpend = checkDelegationLlmSpend({
        activeDelegation,
        actingOrgId: cfg?.organizationId,
        estimatedUsd,
      });
      if (!delSpend.allowed) {
        return c.json(
          openAiError(
            delSpend.error ?? 'Delegation LLM spend limit exceeded',
            'insufficient_quota',
            'spellguard_delegation_spend_limit',
          ),
          402,
        );
      }
      delegationReservedUsd = delSpend.reservedUsd ?? 0;
      delegationSpendLedgerKey = delSpend.ledgerKey;
    }

    const releaseDelegationReservation = () => {
      if (delegationReservedUsd > 0 && delegationSpendLedgerKey) {
        reconcileDelegationSpend(
          delegationSpendLedgerKey,
          'llm',
          delegationReservedUsd,
          0,
        );
        delegationReservedUsd = 0;
      }
    };

    // 4. FORWARD UPSTREAM — relay the caller's per-agent (spend-capped) key
    //    verbatim; never log or persist it.
    //
    //    Two modes, both of which hand the inbound check a COMPLETE completion:
    //    • non-streaming (default): coerce `stream:false` and read the JSON.
    //    • streaming (`stream:true`, Phase 3a): ask the provider to stream, then
    //      consume the SSE in full and assemble it. The caller still gets real
    //      SSE framing (so stock SDKs work) but ZERO tokens leak before policy
    //      runs. Streaming also gets an IDLE-based read timeout instead of the
    //      wall-clock one, so a long generation completes as long as tokens keep
    //      arriving (design §7 Phase 3 acceptance bar). Phase 3b adds the
    //      delay-buffer mode that trades a bounded leak for real TTFT.
    const wantsStream = reqBody.stream === true;
    let upstream: Response;
    try {
      upstream = await fetch(`${UPSTREAM_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: c.req.header('authorization') ?? '',
        },
        body: JSON.stringify({
          ...reqBody,
          stream: wantsStream,
          // Ask OpenRouter to return authoritative usage.cost on the completion.
          // `stream_options.include_usage` is the OpenAI-compatible spelling that
          // makes the provider emit a final usage-bearing chunk when streaming —
          // without it a streamed call would meter as 0 tokens.
          usage: { include: true },
          ...(wantsStream ? { stream_options: { include_usage: true } } : {}),
        }),
        // Streaming uses a per-read idle watchdog inside consumeSseCompletion;
        // a wall-clock abort here would kill a healthy long generation.
        signal: wantsStream
          ? undefined
          : AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
    } catch (err) {
      // Keep the pre-flight reservation on network/timeout errors: the upstream
      // provider may still have executed and billed the request.
      return c.json(
        openAiError(
          `Upstream request failed: ${err instanceof Error ? err.message : 'unknown'}`,
          'server_error',
        ),
        502,
      );
    }
    if (!upstream.ok) {
      if (isConfirmedUnbilledUpstreamStatus(upstream.status)) {
        releaseDelegationReservation();
      }
      // Relay the provider's error status + body verbatim (the SDK expects it).
      const errText = await upstream.text();
      return new Response(errText, {
        status: upstream.status,
        headers: { 'content-type': 'application/json' },
      });
    }

    let completion: OpenAiChatCompletion;
    let replayEvents: string[] | null = null;
    if (wantsStream) {
      if (!upstream.body) {
        return c.json(
          openAiError('Upstream returned no stream body', 'server_error'),
          502,
        );
      }

      // 4b. LIVE STREAMING (Phase 3b). `passthrough` when nothing could withhold,
      //     `buffer` when every blocking policy opted in. Both return while bytes
      //     are still flowing, so metering + the inbound audit event move into
      //     onComplete, and the delivery guard is held until the stream ends.
      const inboundBindings: ResolvedPolicyBinding[] =
        selectModelTrafficBindings(agentId, 'inbound', cfg, identity);
      const { mode, bufferChars } = resolveStreamMode(inboundBindings, {
        hasTools: reqBody.tools !== undefined,
        posture: cfg?.streamingPosture,
      });

      if (mode !== 'block-first') {
        let lastChecks: PolicyCheckResult[] = [];
        // The handler's own `finally` decrements once on return; take a second
        // reference so the recycle guard still counts this delivery as in-flight
        // while the stream drains (3c — otherwise the verifier could self-recycle
        // mid-stream).
        beginDelivery();
        let released = false;
        const releaseDelivery = (): void => {
          if (!released) {
            released = true;
            endDelivery();
          }
        };

        const body = streamWithPolicy({
          upstream: upstream.body,
          mode,
          bufferChars,
          evaluate: async (text: string) => {
            if (inboundBindings.length === 0) return { blocked: false };
            lastChecks = await evaluatePolicies(inboundBindings, text, {
              agentId,
              direction: 'inbound',
              agentStatus: cfg?.agentStatus,
              identity: cfg?.identityContext,
            });
            const d = evaluateResponseDisposition([], lastChecks);
            return { blocked: d.blocked, policyName: d.policyName };
          },
          onComplete: (assembled, blocked) => {
            try {
              const u = assembled.usage as OpenAiUsage | undefined;
              recordCompletionSeen(!!u);
              if (u) {
                enqueueGatewayUsage(agentId, {
                  model: reqBody.model ?? 'unknown',
                  promptTokens: reqCount(u.prompt_tokens),
                  completionTokens: reqCount(u.completion_tokens),
                  cachedInputTokens: optCount(
                    u.prompt_tokens_details?.cached_tokens,
                  ),
                  reasoningTokens: optCount(
                    u.completion_tokens_details?.reasoning_tokens,
                  ),
                  totalTokens: reqCount(u.total_tokens),
                  costUsd: typeof u.cost === 'number' ? u.cost : null,
                });
                if (activeDelegation) {
                  const key =
                    delegationSpendLedgerKey ??
                    delegationSpendKey(activeDelegation);
                  const actualCost =
                    typeof u.cost === 'number'
                      ? u.cost
                      : estimateLlmActualCostUsd({
                          model: reqBody.model,
                          inputTokens: reqCount(u.prompt_tokens),
                          outputTokens: reqCount(u.completion_tokens),
                        });
                  if (delegationReservedUsd > 0 || actualCost > 0) {
                    reconcileDelegationSpend(
                      key,
                      'llm',
                      delegationReservedUsd,
                      actualCost,
                    );
                  } else {
                    recordDelegationSpend(key, 'llm', 0);
                  }
                }
              }
              reportBilateralEvent(
                // The commitment covers the completion the caller actually
                // received. In `buffer` mode the policy check saw only the
                // delayed prefix, so the committed content is a superset of
                // the evaluated content — the row proves what was delivered.
                makeArchivedCommitment(
                  agentId,
                  synthesizeCompletionContent(assembled),
                  'inbound',
                ),
                resolveResponseLevel(lastChecks.map((x) => x.responseLevel)),
                lastChecks,
                'inbound',
                agentId,
                'llm-completion',
                {
                  model: reqBody.model,
                  streamMode: mode,
                  blocked,
                  appliedPolicies: inboundBindings.length,
                },
              );
              if (shouldQuarantineFromChecks(lastChecks)) {
                void handleQuarantine(
                  agentId,
                  buildQuarantineReason(lastChecks) ||
                    'LLM completion triggered quarantine',
                ).catch(() => {});
              }
            } finally {
              releaseDelivery();
            }
          },
        });
        return new Response(body, { status: 200, headers: SSE_HEADERS });
      }

      try {
        const consumed = await consumeSseCompletion(upstream.body);
        completion = consumed.completion as OpenAiChatCompletion;
        replayEvents = consumed.rawEvents;
      } catch (err) {
        // Idle timeout / oversize / malformed stream — nothing has been sent to
        // the caller yet, so a clean error response is still possible.
        return c.json(
          openAiError(
            `Upstream stream failed: ${err instanceof Error ? err.message : 'unknown'}`,
            'server_error',
          ),
          502,
        );
      }
    } else {
      completion = (await upstream.json()) as OpenAiChatCompletion;
    }

    // Meter this call (fire-and-forget): the provider's authoritative token
    // counts + cost. Emitted on the success path REGARDLESS of the inbound
    // withhold below — the tokens were really billed.
    const usage = completion.usage;
    recordCompletionSeen(!!usage);
    if (usage) {
      enqueueGatewayUsage(agentId, {
        model: reqBody.model ?? 'unknown',
        promptTokens: reqCount(usage.prompt_tokens),
        completionTokens: reqCount(usage.completion_tokens),
        cachedInputTokens: optCount(usage.prompt_tokens_details?.cached_tokens),
        reasoningTokens: optCount(
          usage.completion_tokens_details?.reasoning_tokens,
        ),
        totalTokens: reqCount(usage.total_tokens),
        costUsd: typeof usage.cost === 'number' ? usage.cost : null,
      });
      if (activeDelegation) {
        const key =
          delegationSpendLedgerKey ?? delegationSpendKey(activeDelegation);
        const actualCost =
          typeof usage.cost === 'number'
            ? usage.cost
            : estimateLlmActualCostUsd({
                model: reqBody.model,
                inputTokens: reqCount(usage.prompt_tokens),
                outputTokens: reqCount(usage.completion_tokens),
              });
        reconcileDelegationSpend(key, 'llm', delegationReservedUsd, actualCost);
      }
    }

    // 5. POST-FLIGHT — the completion returning to the agent is an INBOUND
    //    check on the 'llm' leg.
    const completionContent = synthesizeCompletionContent(completion);
    const inboundBindings = selectModelTrafficBindings(
      agentId,
      'inbound',
      cfg,
      identity,
    );
    const inboundChecks: PolicyCheckResult[] = cfg
      ? await evaluatePolicies(inboundBindings, completionContent, {
          agentId,
          direction: 'inbound',
          agentStatus: cfg.agentStatus,
          identity: cfg.identityContext,
        })
      : [];
    reportBilateralEvent(
      makeArchivedCommitment(agentId, completionContent, 'inbound'),
      resolveResponseLevel(inboundChecks.map((x) => x.responseLevel)),
      inboundChecks,
      'inbound',
      agentId,
      'llm-completion',
      { model: reqBody.model, appliedPolicies: inboundBindings.length },
    );
    if (shouldQuarantineFromChecks(inboundChecks)) {
      await handleQuarantine(
        agentId,
        buildQuarantineReason(inboundChecks) ||
          'LLM completion triggered quarantine',
      );
    }

    // 6. WITHHOLD the completion on a deny (PR #434 primitive). A self-directed
    //    model call has no recipient-outbound peer, so pass [].
    const disposition = evaluateResponseDisposition([], inboundChecks);
    if (disposition.blocked) {
      return c.json(
        openAiError(
          `Response blocked by policy: ${disposition.policyName ?? 'spellguard'}`,
          'invalid_request_error',
          'spellguard_policy_block',
        ),
        disposition.responseLevel === 'rate_limit' ? 429 : 403,
      );
    }

    // redact/flag do NOT withhold; v1 treats them as log-only pass-through
    // (span-rewriting the structured completion body is Phase 3b).

    // Streaming: the completion passed policy, so replay the provider's own
    // buffered events VERBATIM. Re-serializing our assembled view would drop
    // provider-specific fields and flatten tool-call deltas, so we emit the
    // original bytes and let the SDK reassemble exactly as it would have.
    if (replayEvents) {
      return new Response(sseReplayStream(replayEvents), {
        status: 200,
        headers: SSE_HEADERS,
      });
    }

    // If the caller didn't ask for usage, strip the OpenRouter cost accounting
    // we injected so the wire response is unchanged for them (JSON.stringify
    // omits undefined). The standard token `usage` object stays.
    if (reqBody.usage === undefined && completion.usage) {
      completion.usage.cost = undefined;
      completion.usage.cost_details = undefined;
    }
    return c.json(completion);
  } finally {
    endDelivery();
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// Anthropic Messages and OpenAI Responses
// ═════════════════════════════════════════════════════════════════════════════
//
// `POST /v1/messages` (and `/v1/messages/count_tokens`) for Anthropic Messages
// clients, and `POST /v1/responses` for OpenAI Responses clients, on the same
// identity, policy selection, spend gate and metering as
// `/v1/chat/completions`. What differs from the chat route:
//
// - The request is read with the shared parsers (`@spellguard/llm-wire-formats`)
//   as typed parts: text on the vendor instruction channel and text the model
//   wrote skip the injection detectors, as on `/v1/content/evaluate`
//   (`evaluateParts`). Every other string the body carries is evaluated too
//   (`unreadRequestText`, field rules in `REQUEST_FIELDS`), so nothing goes
//   upstream unchecked. Server-side MCP connections are refused.
// - Bindings come from `selectModelTrafficBindings`, as on the chat route,
//   so all four routes agree for one agent: the rule is chosen from the
//   agent's policy record when the agent was authenticated, and is the
//   broad rule otherwise (`model-traffic-selection.ts`). Each audit row
//   records how many applied (`appliedPolicies`).
// - A request body over `WIRE_BODY_MAX_BYTES`, sent or decoded, gets 413.
// - The request goes upstream byte for byte, with its own `Content-Encoding`.
//   A rewritten body busts the prompt cache, and Anthropic rejects one that
//   touches signed thinking blocks (internal design notes, Phase 0 Q3).
// - A streamed response keeps each provider frame's bytes, `event:` line
//   included. When a blocking policy is bound, the whole stream is held
//   (`block-first`), so every tool call is held until the final check, and
//   every copy of a call the client could act on is read. A tool call that
//   blocks on its own is withheld: replaced in place by a notice, and the
//   rest of the response is released. Anything else that blocks, or a
//   response whose copies disagree, is withheld whole, as on the chat route.
// - The `buffer` posture is not offered on these routes yet; a stream that
//   would get it is held whole instead (zero leak). A call that sends tools
//   never gets `buffer` anyway.
//
// The caller's own key is relayed, as on the chat route; the upstream is the
// deployment's one base URL.

/** The two wire formats these routes speak. */
export type GatewayWire = ToolCallWire;

/**
 * How each top-level request field is treated.
 * - `parsed`: read as typed parts by `parseRequest`.
 * - `evaluated`: carries text the parser does not read (a free-text field,
 *   or one whose strings could carry content); every string in it is
 *   evaluated as `text` by `unreadRequestText`.
 * - `identifier`: an id. Forwarded unread only when it has the strict shape
 *   `IDENTIFIER_PATHS` gives for it (`@spellguard/llm-wire-formats`); any
 *   other value is evaluated as text, so the field cannot carry content.
 *   Ids nested in other fields (`metadata.user_id`, a Gemini tool-call id,
 *   a thinking signature, a reasoning item's `encrypted_content`) are listed
 *   there too; every other id a request carries is read.
 * - `inert`: numbers, booleans, or the model id that routes the call; its
 *   strings are not evaluated. The reason is given per field.
 * - `refused`: the request is refused when it is present.
 * A field not listed is evaluated, so a new field is never forwarded
 * unchecked; the test suite fails until each field it sends is listed here.
 */
export type RequestFieldRule =
  | 'parsed'
  | 'evaluated'
  | 'identifier'
  | 'inert'
  | 'refused';

export const REQUEST_FIELDS: Record<
  GatewayWire,
  Readonly<Record<string, RequestFieldRule>>
> = {
  'anthropic-messages': {
    system: 'parsed',
    messages: 'parsed',
    tools: 'parsed',
    // The model id routes the call; it is not text the model reads.
    model: 'inert',
    // Numbers and booleans only.
    max_tokens: 'inert',
    temperature: 'inert',
    top_k: 'inert',
    top_p: 'inert',
    stream: 'inert',
    stop_sequences: 'evaluated',
    metadata: 'evaluated',
    tool_choice: 'evaluated',
    thinking: 'evaluated',
    service_tier: 'evaluated',
    container: 'evaluated',
    context_management: 'evaluated',
    // Makes the provider connect to a server of the caller's choosing, with
    // the caller's credentials, outside the sandbox network policy.
    mcp_servers: 'refused',
  },
  'openai-responses': {
    instructions: 'parsed',
    input: 'parsed',
    tools: 'parsed',
    prompt: 'parsed',
    // The model id routes the call; it is not text the model reads.
    model: 'inert',
    // Numbers and booleans only.
    stream: 'inert',
    max_output_tokens: 'inert',
    max_tool_calls: 'inert',
    temperature: 'inert',
    top_p: 'inert',
    top_logprobs: 'inert',
    parallel_tool_calls: 'inert',
    store: 'inert',
    background: 'inert',
    metadata: 'evaluated',
    text: 'evaluated',
    reasoning: 'evaluated',
    tool_choice: 'evaluated',
    include: 'evaluated',
    // A response or conversation id is hex, and a card fits in hex: read.
    previous_response_id: 'evaluated',
    prompt_cache_key: 'identifier',
    safety_identifier: 'identifier',
    user: 'identifier',
    service_tier: 'evaluated',
    truncation: 'evaluated',
    stream_options: 'evaluated',
    conversation: 'evaluated',
  },
};

/** The top-level fields whose strings are not evaluated, per wire. */
function inertFields(wire: GatewayWire): Set<string> {
  return new Set(
    Object.entries(REQUEST_FIELDS[wire])
      .filter(([, rule]) => rule === 'inert')
      .map(([field]) => field),
  );
}

/**
 * Why a request is refused before any check, or undefined. A server-side
 * MCP connection (Anthropic `mcp_servers`, a Responses `mcp` tool) makes the
 * provider call a server the caller chose, with credentials the caller gave,
 * from outside the sandbox and its network policy.
 */
export function refusedRequestField(
  wire: GatewayWire,
  body: Record<string, unknown>,
): string | undefined {
  for (const [field, rule] of Object.entries(REQUEST_FIELDS[wire])) {
    if (rule === 'refused' && body[field] !== undefined) {
      return `${field} is not accepted by this gateway`;
    }
  }
  // An MCP tool, call or result anywhere a list of them can sit: top-level
  // `tools`, an `additional_tools` input item, a namespace's tools, history.
  // Iterative, so nesting cannot exhaust the stack.
  const stack: unknown[] = [body];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      stack.push(...value);
    } else if (isObj(value)) {
      if (
        typeof value.type === 'string' &&
        (value.type === 'mcp' || value.type.startsWith('mcp_'))
      ) {
        return `items of type ${value.type} are not accepted by this gateway`;
      }
      stack.push(...Object.values(value));
    }
  }
  return undefined;
}

/**
 * Note the bindings a wire-format call was checked against, and say so when
 * there were none, as `/v1/content/evaluate` reports `appliedPolicies`: an
 * `allow` against nothing is not a judgement.
 */
function noteAppliedPolicies(
  agentId: string,
  direction: 'inbound' | 'outbound',
  bindings: ResolvedPolicyBinding[],
): number {
  if (bindings.length === 0) {
    console.info(
      `[llm-gateway] no_llm_policies agent=${agentId} direction=${direction}`,
    );
  }
  return bindings.length;
}

/**
 * The largest request body these routes accept, as sent and as decoded,
 * refused with 413 before it is read whole or decoded past it. It matches
 * the largest body the sandbox egress buffers for a gateway request; a test
 * keeps the two equal.
 */
export const WIRE_BODY_MAX_BYTES = 16 * 1024 * 1024;

/** Thrown when a request body passes `WIRE_BODY_MAX_BYTES`. */
class BodyTooLargeError extends Error {}

/**
 * The deepest nesting of objects and arrays these routes accept. Model API
 * bodies, tool schemas included, sit far below it.
 */
export const WIRE_MAX_NESTING = 128;

/** Thrown when a request body nests deeper than `WIRE_MAX_NESTING`. */
class BodyTooDeepError extends Error {}

/**
 * Read a request body, stopping as soon as it passes `max` bytes. A declared
 * `Content-Length` over the cap is refused without reading anything.
 */
export async function readCappedBody(
  request: Request,
  max = WIRE_BODY_MAX_BYTES,
): Promise<Buffer> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    throw new BodyTooLargeError();
  }
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

/** Request headers relayed upstream: the caller's own key and the API's own. */
const FORWARD_HEADERS = new Set([
  'accept',
  'authorization',
  'content-encoding',
  'content-type',
  'user-agent',
  'x-api-key',
]);
/** Header prefixes relayed upstream (`anthropic-version`, `anthropic-beta`, `openai-beta`). */
const FORWARD_PREFIXES = ['anthropic-', 'openai-'];

/**
 * The request headers sent upstream. An allowlist: Spellguard's own headers
 * (the agent secret, the sandbox attestation) and anything else the caller
 * set never leave the gateway. `Accept-Encoding` is left to `fetch`, which
 * decodes what it asks for.
 */
export function upstreamHeaders(
  headers: Headers | Record<string, string>,
): Record<string, string> {
  const entries =
    headers instanceof Headers
      ? [...headers.entries()]
      : Object.entries(headers);
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    const lower = name.toLowerCase();
    if (
      FORWARD_HEADERS.has(lower) ||
      FORWARD_PREFIXES.some((p) => lower.startsWith(p))
    ) {
      out[lower] = value;
    }
  }
  return out;
}

type ErrorKind =
  | 'authentication'
  | 'permission'
  | 'rate_limit'
  | 'billing'
  | 'invalid_request'
  | 'request_too_large'
  | 'server';

const ANTHROPIC_ERROR_TYPES: Record<ErrorKind, string> = {
  authentication: 'authentication_error',
  permission: 'permission_error',
  rate_limit: 'rate_limit_error',
  billing: 'billing_error',
  invalid_request: 'invalid_request_error',
  // The SDK's error types (0.100.1) have no size-specific one.
  request_too_large: 'invalid_request_error',
  server: 'api_error',
};

const OPENAI_ERROR_TYPES: Record<ErrorKind, string> = {
  authentication: 'authentication_error',
  permission: 'invalid_request_error',
  rate_limit: 'invalid_request_error',
  billing: 'insufficient_quota',
  invalid_request: 'invalid_request_error',
  request_too_large: 'invalid_request_error',
  server: 'server_error',
};

/** An error body in the wire's own shape. */
export function wireErrorBody(
  wire: GatewayWire,
  kind: ErrorKind,
  message: string,
  code?: string,
): Record<string, unknown> {
  if (wire === 'anthropic-messages') {
    return {
      type: 'error',
      error: { type: ANTHROPIC_ERROR_TYPES[kind], message },
    };
  }
  return openAiError(message, OPENAI_ERROR_TYPES[kind], code);
}

function wireError(
  c: Context,
  wire: GatewayWire,
  status: 400 | 401 | 402 | 403 | 413 | 415 | 429 | 502 | 503,
  kind: ErrorKind,
  message: string,
  code?: string,
): Response {
  return c.json(wireErrorBody(wire, kind, message, code), status);
}

/** The frame a stream ends with when it fails after bytes were sent. */
export function wireErrorFrame(
  wire: GatewayWire,
  message: string,
  sequenceNumber?: number,
): string {
  if (wire === 'anthropic-messages') {
    // The Anthropic SDK throws on an `error` event, with `error.type`.
    return sseFrame('error', wireErrorBody(wire, 'server', message));
  }
  return sseFrame('error', {
    type: 'error',
    code: 'spellguard_stream_error',
    message,
    param: null,
    ...(sequenceNumber !== undefined
      ? { sequence_number: sequenceNumber }
      : {}),
  });
}

/** Token counts in the shape `enqueueGatewayUsage` takes. */
interface GatewayUsage {
  promptTokens: number;
  completionTokens: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  totalTokens: number;
  costUsd: number | null;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The upstream's own dollar figure (OpenRouter's `usage.cost`), or null. */
const reportedCost = (u: Json): number | null =>
  typeof u.cost === 'number' && Number.isFinite(u.cost) && u.cost >= 0
    ? u.cost
    : null;

/**
 * Anthropic usage. Total input is `input_tokens` plus both cache counts
 * (cache writes and reads are billed input too).
 */
function anthropicUsage(u: Json): GatewayUsage {
  const input =
    reqCount(u.input_tokens) +
    reqCount(u.cache_creation_input_tokens) +
    reqCount(u.cache_read_input_tokens);
  const output = reqCount(u.output_tokens);
  return {
    promptTokens: input,
    completionTokens: output,
    cachedInputTokens: optCount(u.cache_read_input_tokens),
    totalTokens: input + output,
    costUsd: reportedCost(u),
  };
}

function responsesUsage(u: Json): GatewayUsage {
  const input = reqCount(u.input_tokens);
  const output = reqCount(u.output_tokens);
  const inDetails = isObj(u.input_tokens_details) ? u.input_tokens_details : {};
  const outDetails = isObj(u.output_tokens_details)
    ? u.output_tokens_details
    : {};
  return {
    promptTokens: input,
    completionTokens: output,
    cachedInputTokens: optCount(inDetails.cached_tokens),
    reasoningTokens: optCount(outDetails.reasoning_tokens),
    totalTokens: reqCount(u.total_tokens) || input + output,
    costUsd: reportedCost(u),
  };
}

/**
 * Collects a response's usage: from `message_start` and `message_delta`
 * (Anthropic, where the delta's counts are cumulative and win), or the
 * terminal `response` (OpenAI Responses), or a whole JSON body.
 */
export class UsageTracker {
  private raw: Json | undefined;
  private finalSeen = false;

  constructor(private readonly wire: GatewayWire) {}

  onEvent(event: Json | undefined): void {
    if (!event) return;
    if (this.wire === 'anthropic-messages') {
      if (event.type === 'message_start' && isObj(event.message)) {
        this.merge(event.message.usage);
      } else if (event.type === 'message_delta') {
        this.merge(event.usage);
        if (isObj(event.usage)) this.finalSeen = true;
      }
      return;
    }
    if (
      typeof event.type === 'string' &&
      event.type.startsWith('response.') &&
      isObj(event.response) &&
      isObj(event.response.usage)
    ) {
      this.raw = event.response.usage;
      if (
        event.type === 'response.completed' ||
        event.type === 'response.incomplete'
      ) {
        this.finalSeen = true;
      }
    }
  }

  onJson(body: Json | undefined): void {
    if (body && isObj(body.usage)) {
      this.raw = body.usage;
      this.finalSeen = true;
    }
  }

  /**
   * True only when final provider usage was observed (a whole JSON response,
   * Anthropic `message_delta`, or OpenAI `response.completed`), rather than
   * interim streaming counts such as Anthropic `message_start`.
   */
  hasFinalUsage(): boolean {
    return this.finalSeen;
  }

  usage(): GatewayUsage | undefined {
    if (!this.raw) return undefined;
    return this.wire === 'anthropic-messages'
      ? anthropicUsage(this.raw)
      : responsesUsage(this.raw);
  }

  private merge(usage: unknown): void {
    if (!isObj(usage)) return;
    const merged: Json = { ...this.raw };
    for (const [k, v] of Object.entries(usage)) {
      if (v !== null && v !== undefined) merged[k] = v;
    }
    this.raw = merged;
  }
}

/**
 * Whether a usage record is sent to management. Only one with dollars: the
 * first gateway-metered record marks the agent `metering_authority =
 * 'gateway'`, which stands the key-usage poller down for good
 * (`gateway-usage-ingest.ts`), and a record with no dollars would then leave
 * the agent's spend uncounted, so its hard limit could never trip. Without a
 * reported cost the call is left to the poller, which reads the dollars
 * from the provider key.
 */
export function shouldMeter(usage: GatewayUsage | undefined): boolean {
  return usage !== undefined && usage.costUsd !== null;
}

/** What the response check decided. */
export type InboundOutcome =
  | { action: 'release' }
  | { action: 'withhold-calls'; withheld: Map<string, string> }
  | { action: 'block'; policyName: string; responseLevel: string };

type EvaluateOptions = Parameters<typeof evaluatePolicies>[2];

/** The notice a withheld tool call is replaced by. Never quotes content. */
export function toolCallNotice(name: string, policyName: string): string {
  return `[Spellguard] The ${name || 'tool'} call was withheld: blocked by policy ${policyName}. It was not run.`;
}

/** Bindings that judge content alone, so a re-run on a part is sound. */
const isContentCheck = (b: ResolvedPolicyBinding): boolean =>
  b.effect !== 'rate_limit' && !STATEFUL_POLICY_TYPES.has(b.policyType);

/**
 * Decide a blocked response's fate. The tool calls can be withheld on their
 * own when every denying policy is a content check on this leg's bindings
 * (not a quarantine or rate limit, not a stateful policy), every copy of each
 * call agrees (`ResponseAssembler.ambiguous` is false), the calls that block
 * on their own are found by re-running those policies one part at a time
 * (`attributeBlock`), none of the text blocks on its own, and what is left
 * passes again. Otherwise the whole response is withheld.
 */
export async function decideInbound(
  bindings: ResolvedPolicyBinding[],
  assembler: ResponseAssembler,
  checks: PolicyCheckResult[],
  options: EvaluateOptions,
): Promise<InboundOutcome> {
  const disposition = evaluateResponseDisposition([], checks);
  if (!disposition.blocked) return { action: 'release' };
  const whole: InboundOutcome = {
    action: 'block',
    policyName: disposition.policyName ?? 'spellguard',
    responseLevel: disposition.responseLevel,
  };
  const byId = new Map(bindings.map((b) => [b.policyId, b]));
  const attributable = checks
    .filter((check) => check.decision === 'deny')
    .every((check) => {
      const binding = byId.get(check.policyId);
      return (
        check.responseLevel === 'block' &&
        binding !== undefined &&
        isContentCheck(binding)
      );
    });
  const calls = assembler.toolCallParts();
  if (!attributable || calls.length === 0 || assembler.ambiguous) {
    return whole;
  }

  const callIds = new Set(calls.map((call) => call.id));
  const base = assembler.partsWithout(callIds);
  const candidates: ContentPart[] = [
    ...base,
    ...calls.map((call) => ({ type: 'tool_use', value: call.value })),
  ];
  const blocking = await attributeBlock(bindings, candidates, checks, options);
  if (blocking.length === 0 || blocking.some((i) => i < base.length)) {
    return whole;
  }
  const withheld = new Map<string, string>();
  for (const i of blocking) {
    const call = calls[i - base.length];
    withheld.set(call.id, toolCallNotice(call.name, whole.policyName));
  }
  const rest = assembler.partsWithout(new Set(withheld.keys()));
  if (rest.length > 0) {
    const again = await evaluateParts(
      bindings.filter(isContentCheck),
      rest,
      options,
    );
    if (evaluateResponseDisposition([], again).blocked) return whole;
  }
  return { action: 'withhold-calls', withheld };
}

interface WireCallOptions {
  wire: GatewayWire;
  /** Path under the upstream base URL (`/messages`, `/responses`, ...). */
  upstreamPath: string;
  /** A token count: request check only, the answer relayed as it is. */
  countOnly?: boolean;
}

/**
 * True only for upstream HTTP status codes that confirm the provider rejected
 * the request before billing tokens (4xx except 408 Request Timeout). Network
 * errors, client aborts, and 5xx timeouts have ambiguous billing outcomes and
 * must retain the pre-flight reservation.
 */
export function isConfirmedUnbilledUpstreamStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408;
}
interface WireCall {
  c: Context;
  wire: GatewayWire;
  agentId: string;
  /** Whether the agent secret was confirmed for `agentId`. */
  identity: AgentIdentity;
  cfg: Awaited<ReturnType<typeof getAgentPolicies>>;
  /** The caller's bytes, sent upstream unchanged. */
  raw: Buffer;
  /** Facts read from the body before the parts were blanked. */
  model: string | undefined;
  stream: boolean;
  hasTools: boolean;
  maxOutputTokens: number | undefined;
  /** Every content part of the request: the parsed ones, then the rest. */
  parts: ContentPart[];
  countOnly: boolean;
  /** Active transitive delegation resolved from header/cache (#2811, #2813). */
  activeDelegation: DelegationPayload | null;
  delegationReservedUsd?: number;
  delegationSpendLedgerKey?: string;
}

function evaluateOptions(
  call: WireCall,
  direction: 'inbound' | 'outbound',
): EvaluateOptions {
  return {
    agentId: call.agentId,
    direction,
    agentStatus: call.cfg?.agentStatus,
    identity: call.cfg?.identityContext,
  };
}

/** A policy refusal: 429 for a rate limit, 403 otherwise. */
function policyError(
  c: Context,
  wire: GatewayWire,
  level: string,
  message: string,
): Response {
  return level === 'rate_limit'
    ? wireError(c, wire, 429, 'rate_limit', message, 'spellguard_policy_block')
    : wireError(c, wire, 403, 'permission', message, 'spellguard_policy_block');
}

/** zlib's refusal to decode past `maxOutputLength`. */
const isBufferTooLarge = (err: unknown): boolean =>
  err instanceof RangeError &&
  (err as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE';

const tooLarge = (c: Context, wire: GatewayWire): Response =>
  wireError(
    c,
    wire,
    413,
    'request_too_large',
    `Request body exceeds ${WIRE_BODY_MAX_BYTES} bytes`,
    'spellguard_body_too_large',
  );

/**
 * Decode and parse a request body: the facts the gateway needs from it, why
 * it is refused (if it is), its typed parts, then every string the parts do
 * not cover, as `text`. Throws what `decodeBody` and `parseRequest` throw,
 * zlib's RangeError when the decoded body passes the cap, and
 * `BodyTooDeepError` when it nests deeper than `WIRE_MAX_NESTING`.
 */
export function readWireRequest(
  wire: GatewayWire,
  raw: Buffer,
  contentEncoding: string | undefined,
): {
  model: string | undefined;
  stream: boolean;
  hasTools: boolean;
  maxOutputTokens: number | undefined;
  refused: string | undefined;
  parts: ContentPart[];
} {
  const decoded = decodeBody(raw, contentEncoding, WIRE_BODY_MAX_BYTES);
  if (jsonNestingExceeds(decoded.toString('utf8'), WIRE_MAX_NESTING)) {
    throw new BodyTooDeepError();
  }
  const parsed = parseRequest(wire, decoded);
  const { body } = parsed;
  const maxOutputTokens =
    typeof body.max_output_tokens === 'number'
      ? body.max_output_tokens
      : typeof body.max_completion_tokens === 'number'
        ? body.max_completion_tokens
        : typeof body.max_tokens === 'number'
          ? body.max_tokens
          : undefined;
  // Read before `unreadRequestText` blanks the parts in `body`.
  const facts = {
    model: typeof body.model === 'string' ? body.model : undefined,
    stream: body.stream === true,
    hasTools: body.tools !== undefined,
    maxOutputTokens,
    refused: refusedRequestField(wire, body),
  };
  const parts: ContentPart[] = [...parsed.current, ...parsed.history].map(
    ({ type, value }) => ({ type, value }),
  );
  // Everything else the body says, as one part.
  const unread = unreadRequestText(wire, parsed, inertFields(wire));
  if (unread) parts.push({ type: 'text', value: unread });
  return { ...facts, parts };
}

/**
 * Identity, then the body: decoded and parsed for the checks, kept as sent
 * for the upstream. Returns the error response when either fails.
 */
async function readWireCall(
  c: Context,
  opts: WireCallOptions,
): Promise<WireCall | Response> {
  const { wire } = opts;
  const agentId = c.req.header('X-Spellguard-Agent-Id');
  if (!agentId) {
    return wireError(
      c,
      wire,
      401,
      'authentication',
      'Missing X-Spellguard-Agent-Id',
    );
  }
  const { rejection, identity } = await checkAgentSecret(
    c,
    agentId,
    resolveIdentityMode(),
    'llm-gateway',
  );
  if (rejection) {
    return wireError(
      c,
      wire,
      rejection.status,
      'authentication',
      rejection.reason,
    );
  }
  let raw: Buffer;
  try {
    raw = await readCappedBody(c.req.raw);
  } catch (err) {
    if (!(err instanceof BodyTooLargeError)) throw err;
    return tooLarge(c, wire);
  }
  let request: ReturnType<typeof readWireRequest>;
  try {
    request = readWireRequest(wire, raw, c.req.header('content-encoding'));
  } catch (err) {
    if (err instanceof UnsupportedEncodingError) {
      return wireError(c, wire, 415, 'invalid_request', err.message);
    }
    if (isBufferTooLarge(err)) return tooLarge(c, wire);
    if (err instanceof BodyTooDeepError || err instanceof RangeError) {
      // A RangeError other than zlib's cap is a stack overflow.
      return wireError(
        c,
        wire,
        400,
        'invalid_request',
        `Request body nests deeper than ${WIRE_MAX_NESTING} levels`,
        'spellguard_body_too_deep',
      );
    }
    return wireError(
      c,
      wire,
      400,
      'invalid_request',
      err instanceof UnparseableBodyError ? err.message : 'Invalid body',
    );
  }
  if (request.refused) {
    return wireError(
      c,
      wire,
      403,
      'permission',
      request.refused,
      'spellguard_server_tool_refused',
    );
  }
  const cfg = await getAgentPolicies(agentId);
  if (!cfg && process.env.MANAGEMENT_URL) {
    return wireError(c, wire, 503, 'server', 'Policy data unavailable');
  }
  const delegationHeader = c.req.header('X-Spellguard-Delegation');
  const correlationHeader = c.req.header('X-Spellguard-Correlation-Id');
  const delRes = await resolveActiveDelegation({
    actingAgentId: agentId,
    actingOrgId: cfg?.organizationId,
    correlationId: correlationHeader || undefined,
    explicitToken: delegationHeader || undefined,
  });
  if (!delRes.ok) {
    return wireError(
      c,
      wire,
      403,
      'permission',
      delRes.error,
      'spellguard_delegation_invalid',
    );
  }
  return {
    c,
    wire,
    agentId,
    identity,
    cfg,
    raw,
    model: request.model,
    stream: request.stream,
    hasTools: request.hasTools,
    maxOutputTokens: request.maxOutputTokens,
    parts: request.parts,
    countOnly: opts.countOnly === true,
    activeDelegation: delRes.delegation,
  };
}

/**
 * The request leg: the prompt leaving the agent is an OUTBOUND check on
 * 'llm', then the spend gate. Returns the refusal, or null to forward.
 *
 * A token count is free, so it skips the spend gate and the stateful and
 * rate-limit policies, which would count it as a call; its content is still
 * checked.
 */
async function checkWireRequest(call: WireCall): Promise<Response | null> {
  const { c, wire, agentId, cfg, parts } = call;
  let bindings = selectModelTrafficBindings(
    agentId,
    'outbound',
    cfg,
    call.identity,
  );
  if (call.countOnly) bindings = bindings.filter(isContentCheck);
  const appliedPolicies = noteAppliedPolicies(agentId, 'outbound', bindings);
  const checks: PolicyCheckResult[] = cfg
    ? await evaluateParts(bindings, parts, evaluateOptions(call, 'outbound'))
    : [];
  const level = resolveResponseLevel(checks.map((x) => x.responseLevel));
  reportBilateralEvent(
    makeArchivedCommitment(
      agentId,
      parts.map((p) => p.value).join('\n'),
      'outbound',
    ),
    level,
    checks,
    'outbound',
    agentId,
    'llm-completion',
    { model: call.model, wire, appliedPolicies },
  );
  if (shouldQuarantineFromChecks(checks)) {
    await handleQuarantine(
      agentId,
      buildQuarantineReason(checks) || 'LLM prompt triggered quarantine',
    );
  }
  const deny = checks.find((x) => x.decision === 'deny');
  if (deny) {
    // Nothing goes upstream.
    return policyError(c, wire, level, `Blocked by policy: ${deny.policyName}`);
  }
  if (call.activeDelegation) {
    const promptText = parts.map((p) => p.value).join('\n');
    const llmTransitive = await evaluateTransitiveAncestorPolicies({
      activeDelegation: call.activeDelegation,
      actingAgentId: agentId,
      actingOrgId: cfg?.organizationId,
      leg: 'llm',
      direction: 'outbound',
      content: promptText,
      correlationId: call.activeDelegation.correlationId,
    });
    for (const rec of llmTransitive.ancestorAuditRecords) {
      reportBilateralEvent(
        makeArchivedCommitment(agentId, promptText, 'outbound'),
        resolveResponseLevel(rec.checks.map((x) => x.responseLevel)),
        rec.checks,
        'outbound',
        rec.ancestorAgentId,
        'delegation-policy-check',
        {
          model: call.model,
          wire,
          ...buildDelegationAuditMetadata(
            call.activeDelegation,
            rec.ancestorAgentId,
          ),
        },
      );
    }
    if (llmTransitive.denied || llmTransitive.crossOrgRedactChecks.length > 0) {
      return policyError(
        c,
        wire,
        'block',
        llmTransitive.error ?? OPAQUE_UPSTREAM_DENY_MESSAGE,
      );
    }
  }
  if (process.env.MANAGEMENT_URL && !call.countOnly) {
    const gate = await getSpendGate(agentId);
    if (gate?.over) {
      return wireError(
        c,
        wire,
        402,
        'billing',
        `Spend limit exceeded${gate.window ? ` for the ${gate.window} window` : ''}`,
        'spellguard_spend_limit',
      );
    }
  }
  if (call.activeDelegation && !call.countOnly) {
    const estimatedUsd = estimateLlmMaxCostUsd({
      model: call.model,
      promptChars: call.parts.reduce((sum, p) => sum + p.value.length, 0),
      maxOutputTokens: call.maxOutputTokens,
    });
    const delSpend = checkDelegationLlmSpend({
      activeDelegation: call.activeDelegation,
      actingOrgId: cfg?.organizationId,
      estimatedUsd,
    });
    if (!delSpend.allowed) {
      return wireError(
        c,
        wire,
        402,
        'billing',
        delSpend.error ?? 'Delegation LLM spend limit exceeded',
        'spellguard_delegation_spend_limit',
      );
    }
    call.delegationReservedUsd = delSpend.reservedUsd ?? 0;
    call.delegationSpendLedgerKey = delSpend.ledgerKey;
  }
  return null;
}

/** Forward the caller's bytes and key; never log or keep either. */
async function forwardWire(
  call: WireCall,
  upstreamPath: string,
): Promise<Response | { upstream: Response }> {
  const { c, wire } = call;
  const query = new URL(c.req.url).search;
  try {
    const upstream = await fetch(
      `${UPSTREAM_BASE_URL}${upstreamPath}${query}`,
      {
        method: 'POST',
        headers: upstreamHeaders(c.req.raw.headers),
        body: call.raw,
        // A stream gets the idle watchdog in the SSE helpers instead; a
        // wall-clock abort would kill a healthy long generation.
        signal: call.stream
          ? undefined
          : AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      },
    );
    return { upstream };
  } catch (err) {
    // Keep the pre-flight reservation on network/timeout errors: the upstream
    // provider may still have executed and billed the request.
    return wireError(
      c,
      wire,
      502,
      'server',
      `Upstream request failed: ${err instanceof Error ? err.message : 'unknown'}`,
    );
  }
}

/** The response leg's state: what has arrived, its usage, the bindings. */
class InboundLeg {
  readonly assembler: ResponseAssembler;
  readonly usage: UsageTracker;
  readonly bindings: ResolvedPolicyBinding[];
  readonly appliedPolicies: number;

  constructor(private readonly call: WireCall) {
    this.assembler = new ResponseAssembler(call.wire, { readEveryCopy: true });
    this.usage = new UsageTracker(call.wire);
    this.bindings = selectModelTrafficBindings(
      call.agentId,
      'inbound',
      call.cfg,
      call.identity,
    );
    this.appliedPolicies = noteAppliedPolicies(
      call.agentId,
      'inbound',
      this.bindings,
    );
  }

  options(): EvaluateOptions {
    return evaluateOptions(this.call, 'inbound');
  }

  /** The completion so far, checked as an INBOUND leg on 'llm'. */
  async evaluate(): Promise<{
    parts: ContentPart[];
    checks: PolicyCheckResult[];
  }> {
    let parts = this.assembler.parts();
    if (parts.length === 0) parts = this.assembler.fallbackParts();
    const checks =
      this.bindings.length > 0 && parts.length > 0
        ? await evaluateParts(this.bindings, parts, this.options())
        : [];
    return { parts, checks };
  }

  /**
   * Meter the call; the tokens were billed whatever the check decides. Sent
   * to management only with a dollar figure (`shouldMeter`).
   */
  meter(opts?: { failed?: boolean }): void {
    const u = this.usage.usage();
    recordCompletionSeen(!!u);
    if (u && shouldMeter(u)) {
      enqueueGatewayUsage(this.call.agentId, {
        model: this.call.model ?? 'unknown',
        ...u,
      });
    }
    // Reconcile delegation spend ONLY on final provider usage from a completed
    // response/stream. If a stream failed/cancelled or ended without final
    // usage (e.g. only Anthropic `message_start` arrived), keep the conservative
    // pre-flight reservation so billed tokens cannot slip past the cap.
    if (
      u &&
      this.call.activeDelegation &&
      opts?.failed !== true &&
      this.usage.hasFinalUsage()
    ) {
      const actualCost =
        typeof u.costUsd === 'number'
          ? u.costUsd
          : estimateLlmActualCostUsd({
              model: this.call.model,
              inputTokens: u.promptTokens,
              outputTokens: u.completionTokens,
            });
      reconcileDelegationSpend(
        this.call.delegationSpendLedgerKey ??
          delegationSpendKey(this.call.activeDelegation),
        'llm',
        this.call.delegationReservedUsd ?? 0,
        actualCost,
      );
      this.call.delegationReservedUsd = 0;
    }
  }

  async record(
    parts: ContentPart[],
    checks: PolicyCheckResult[],
    extra: Record<string, unknown>,
  ): Promise<void> {
    const { agentId, model, wire } = this.call;
    reportBilateralEvent(
      makeArchivedCommitment(
        agentId,
        parts.map((p) => p.value).join('\n'),
        'inbound',
      ),
      resolveResponseLevel(checks.map((x) => x.responseLevel)),
      checks,
      'inbound',
      agentId,
      'llm-completion',
      { model, wire, appliedPolicies: this.appliedPolicies, ...extra },
    );
    if (shouldQuarantineFromChecks(checks)) {
      await handleQuarantine(
        agentId,
        buildQuarantineReason(checks) || 'LLM completion triggered quarantine',
      );
    }
  }
}

/**
 * Nothing bound could withhold this response: stream it live, frame by
 * frame, and record the check when it ends, however it ends (the client
 * going away included). The delivery guard is released then, not when the
 * handler returns.
 */
function relayLive(
  leg: InboundLeg,
  wire: GatewayWire,
  body: ReadableStream<Uint8Array>,
): Response {
  let lastSequence: number | undefined;
  const stream = relaySseFrames({
    upstream: body,
    onFrame: (frame) => {
      leg.assembler.push(Buffer.from(frame.raw));
      const event = frameJson(frame);
      leg.usage.onEvent(event);
      if (typeof event?.sequence_number === 'number') {
        lastSequence = event.sequence_number;
      }
    },
    errorFrame: (message) =>
      wireErrorFrame(
        wire,
        message,
        lastSequence === undefined ? undefined : lastSequence + 1,
      ),
    onEnd: async (failed) => {
      try {
        leg.assembler.push(Buffer.alloc(0), true);
        leg.meter({ failed });
        const { parts, checks } = await leg.evaluate();
        await leg.record(parts, checks, { streamMode: 'passthrough', failed });
      } finally {
        endDelivery();
      }
    },
  });
  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

/**
 * Hold the whole response (`block-first`, or a JSON body), check it, then
 * release it, withhold its blocked tool calls, or withhold all of it.
 */
async function respondHeld(
  call: WireCall,
  leg: InboundLeg,
  upstream: Response,
  contentType: string,
): Promise<Response> {
  const { c, wire } = call;
  const isSse = contentType.includes('text/event-stream');
  let frames: SseFrame[] | undefined;
  let text: string;
  if (isSse) {
    try {
      if (!upstream.body) throw new Error('no body');
      frames = await consumeSseFrames(upstream.body);
    } catch (err) {
      // Nothing has reached the caller yet, so a clean error is possible.
      return wireError(
        c,
        wire,
        502,
        'server',
        `Upstream stream failed: ${err instanceof Error ? err.message : 'unknown'}`,
      );
    }
    for (const frame of frames) leg.usage.onEvent(frameJson(frame));
    text = frames.map((f) => f.raw).join('');
  } else {
    text = await upstream.text();
    leg.usage.onJson(parseObject(text));
  }
  leg.assembler.push(Buffer.from(text), true);
  leg.meter();

  const { parts, checks } = await leg.evaluate();
  const outcome = await decideInbound(
    leg.bindings,
    leg.assembler,
    checks,
    leg.options(),
  );
  await leg.record(parts, checks, {
    streamMode: isSse ? 'block-first' : 'json',
    ...(outcome.action === 'withhold-calls'
      ? { withheldToolCalls: outcome.withheld.size }
      : {}),
    ...(outcome.action === 'block' ? { blocked: true } : {}),
  });
  if (outcome.action === 'block') {
    return policyError(
      c,
      wire,
      outcome.responseLevel,
      `Response blocked by policy: ${outcome.policyName}`,
    );
  }
  if (outcome.action === 'release') {
    return new Response(frames ? textStream(text) : text, {
      status: 200,
      headers: frames ? SSE_HEADERS : { 'content-type': contentType },
    });
  }
  const body = frames
    ? withholdToolCallsInStream(wire, frames, outcome.withheld)
    : withholdToolCallsInJson(wire, text, outcome.withheld);
  if (stillCarries(wire, body, outcome.withheld, leg.assembler)) {
    // The rewrite missed a call, or left its input in another event (a
    // shape it does not know): fail closed.
    return policyError(
      c,
      wire,
      'block',
      `Response blocked by policy: ${checks.find((x) => x.decision === 'deny')?.policyName ?? 'spellguard'}`,
    );
  }
  return new Response(frames ? textStream(body) : body, {
    status: 200,
    headers: frames ? SSE_HEADERS : { 'content-type': contentType },
  });
}

/** Shorter pieces of a withheld call are too likely to occur by chance. */
const MIN_CARRIED_PIECE = 8;

/**
 * Whether a rewritten response still carries a call that was withheld.
 * Read back with the same assembler: it still asks for the call, or the
 * tool input it assembles (deltas joined per call, whatever their size, and
 * every copy) contains a copy of the withheld call's input, as sent or
 * compared as parsed JSON. Each copy is also searched for in the bytes, as
 * sent or JSON-escaped.
 */
export function stillCarries(
  wire: GatewayWire,
  body: string,
  withheld: ReadonlyMap<string, string>,
  original?: ResponseAssembler,
): boolean {
  const check = new ResponseAssembler(wire, { readEveryCopy: true });
  check.push(Buffer.from(body), true);
  if (check.toolCalls.some((call) => withheld.has(call.id))) return true;
  if (!original) return false;
  const assembled = [
    ...check.parts(),
    ...check.toolCallParts().map((call) => ({ value: call.value })),
  ]
    .map((part) => part.value)
    .join('\n');
  return [...withheld.keys()]
    .flatMap((id) => original.toolCallPieces(id))
    .filter((piece) => piece.length >= MIN_CARRIED_PIECE)
    .some((piece) => {
      const parsed = normalizedJson(piece);
      return (
        body.includes(piece) ||
        body.includes(JSON.stringify(piece).slice(1, -1)) ||
        assembled.includes(piece) ||
        (parsed !== undefined && normalizedPieces(assembled).has(parsed))
      );
    });
}

/** A JSON text in one canonical spelling, or undefined. */
function normalizedJson(text: string): string | undefined {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** The canonical spelling of each line of assembled tool input that is JSON. */
function normalizedPieces(assembled: string): Set<string> {
  const out = new Set<string>();
  for (const line of assembled.split('\n')) {
    const parsed = normalizedJson(line);
    if (parsed !== undefined) out.add(parsed);
  }
  return out;
}

function parseObject(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObj(value) ? value : undefined;
  } catch {
    // Not JSON; the assembler's fallback still reads its text.
    return undefined;
  }
}

/** One Anthropic Messages or OpenAI Responses call through the gateway. */
async function handleWireCall(
  c: Context,
  opts: WireCallOptions,
): Promise<Response> {
  const call = await readWireCall(c, opts);
  if (call instanceof Response) return call;

  // Guard the in-flight window so the RSS self-recycle never kills a live
  // generation. A live stream releases it when the stream ends.
  beginDelivery();
  let streaming = false;
  try {
    const refused = await checkWireRequest(call);
    if (refused) return refused;

    const forwarded = await forwardWire(call, opts.upstreamPath);
    if (forwarded instanceof Response) return forwarded;
    const { upstream } = forwarded;
    const contentType =
      upstream.headers.get('content-type') ?? 'application/json';
    if (!upstream.ok || opts.countOnly) {
      if (
        !upstream.ok &&
        isConfirmedUnbilledUpstreamStatus(upstream.status) &&
        call.delegationReservedUsd &&
        call.delegationReservedUsd > 0 &&
        call.delegationSpendLedgerKey
      ) {
        reconcileDelegationSpend(
          call.delegationSpendLedgerKey,
          'llm',
          call.delegationReservedUsd,
          0,
        );
        call.delegationReservedUsd = 0;
      }
      // Errors and token counts are relayed as the provider sent them.
      return new Response(await upstream.text(), {
        status: upstream.status,
        headers: { 'content-type': contentType },
      });
    }

    const leg = new InboundLeg(call);
    const { mode } = resolveStreamMode(leg.bindings, {
      hasTools: call.hasTools,
      posture: call.cfg?.streamingPosture,
    });
    if (
      mode === 'passthrough' &&
      contentType.includes('text/event-stream') &&
      upstream.body
    ) {
      streaming = true;
      return relayLive(leg, opts.wire, upstream.body);
    }
    // `block-first`, and `buffer` too: these routes hold the whole stream.
    return await respondHeld(call, leg, upstream, contentType);
  } finally {
    if (!streaming) endDelivery();
  }
}

/** `POST /v1/messages`: Anthropic Messages. */
export function handleLlmMessages(c: Context): Promise<Response> {
  return handleWireCall(c, {
    wire: 'anthropic-messages',
    upstreamPath: '/messages',
  });
}

/**
 * `POST /v1/messages/count_tokens`: the same body as a model call (a client
 * can send file contents here to see whether a read fits), so it gets the
 * request check; the count itself is relayed unchanged.
 */
export function handleLlmMessagesCountTokens(c: Context): Promise<Response> {
  return handleWireCall(c, {
    wire: 'anthropic-messages',
    upstreamPath: '/messages/count_tokens',
    countOnly: true,
  });
}

/** `POST /v1/responses`: OpenAI Responses. */
export function handleLlmResponses(c: Context): Promise<Response> {
  return handleWireCall(c, {
    wire: 'openai-responses',
    upstreamPath: '/responses',
  });
}

/** Where the gateway's routes are mounted. */
export interface GatewayRouter {
  post(path: string, handler: (c: Context) => Promise<Response>): unknown;
}

/** Mount every LLM gateway route: Chat Completions, Messages and Responses. */
export function registerLlmGatewayRoutes(app: GatewayRouter): void {
  app.post('/v1/chat/completions', handleLlmChatCompletions);
  app.post('/v1/messages', handleLlmMessages);
  app.post('/v1/messages/count_tokens', handleLlmMessagesCountTokens);
  app.post('/v1/responses', handleLlmResponses);
}
