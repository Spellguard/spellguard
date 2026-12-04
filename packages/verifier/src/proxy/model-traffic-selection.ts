// SPDX-License-Identifier: Apache-2.0

/**
 * Which bindings govern a leg of an agent's traffic, chosen in one place.
 *
 * Model traffic (`'llm'`) gets a rule chosen from the policy record the
 * control plane returned for the agent, read through one table from agent
 * type to rule (`model-traffic-table.ts`), and only when the agent was
 * authenticated; any other caller gets the stricter rule. Nothing in the
 * request can change it: not the route or wire format, not a header, the
 * path, the query or a body field. The gateway's four routes and the egress
 * inspection route select through `selectModelTrafficBindings`, so an agent
 * gets one set of policies on its model traffic whichever way it arrives.
 *
 * `'broad'` selects a superset of `'explicit'`, so it is the stricter rule.
 * An agent gets it (fail closed) when it was not authenticated, or when its
 * type cannot be determined: no framework on the record, a framework the
 * table does not know, or a value of the wrong shape. A record that names
 * several frameworks (a box with more than one) gets the stricter of their
 * rules, so adding a framework to an agent can never weaken what its model
 * traffic is checked against.
 *
 * The sandbox egress legs (`'egress'`, `'ingress'`) are explicit-only on
 * every front door: only a binding scoped `'network'` governs them, from the
 * outbound and inbound lists respectively (`filterByScope`).
 *
 * This module takes no rule from its callers, and is the only one that
 * filters bindings for `'llm'`; a source test holds every other file under
 * `packages/verifier/src` to that.
 */

import { warnImplicitLlmCoverage } from './llm-scope-coverage';
import {
  AGENT_TYPE_BY_FRAMEWORK,
  MODEL_TRAFFIC_SELECTION_BY_AGENT_TYPE,
  type ModelTrafficAgentType,
  type ModelTrafficSelection,
} from './model-traffic-table';
import { filterByScope } from './policy-evaluator';
import type {
  ResolvedPolicyBinding,
  ResolvedPolicyConfig,
} from './policy-evaluator-types';

export type {
  ModelTrafficAgentType,
  ModelTrafficSelection,
} from './model-traffic-table';

/** The rule for an agent whose type cannot be determined. */
export const STRICTER_MODEL_TRAFFIC_SELECTION: ModelTrafficSelection = 'broad';

/**
 * Whether the caller was authenticated as the agent whose record is read:
 * `'verified'` when the control plane confirmed its agent secret (or, on the
 * inspection route, when the worker's box map resolved the box to it).
 */
export type AgentIdentity = 'verified' | 'unverified';

/** The scopes a content leg can be evaluated under. */
export type ContentScope = 'llm' | 'egress' | 'ingress';

/**
 * What the selection reads from the agent's policy record. `agentFrameworks`
 * is typed `unknown` on purpose: it arrives as JSON and is checked here.
 */
export interface AgentModelTrafficRecord {
  readonly agentFrameworks?: unknown;
}

/** The parts of a policy record the selectors read. */
export type PolicyRecord = Pick<ResolvedPolicyConfig, 'inbound' | 'outbound'> &
  AgentModelTrafficRecord;

/** The agent type of one framework slug, or null when it is not known. */
export function agentTypeOfFramework(
  framework: unknown,
): ModelTrafficAgentType | null {
  if (typeof framework !== 'string') return null;
  return Object.hasOwn(AGENT_TYPE_BY_FRAMEWORK, framework)
    ? AGENT_TYPE_BY_FRAMEWORK[framework]
    : null;
}

/**
 * The rule the table gives this record. `'explicit'` only when the record
 * names at least one framework and every one of them is known and maps to
 * `'explicit'`; otherwise the stricter rule. It does not know whether the
 * agent was authenticated; `selectModelTrafficBindings` does.
 */
export function modelTrafficSelectionFor(
  record: AgentModelTrafficRecord | null | undefined,
): ModelTrafficSelection {
  const frameworks = record?.agentFrameworks;
  if (!Array.isArray(frameworks) || frameworks.length === 0) {
    return STRICTER_MODEL_TRAFFIC_SELECTION;
  }
  for (const framework of frameworks) {
    const type = agentTypeOfFramework(framework);
    if (
      type === null ||
      MODEL_TRAFFIC_SELECTION_BY_AGENT_TYPE[type] !== 'explicit'
    ) {
      return STRICTER_MODEL_TRAFFIC_SELECTION;
    }
  }
  return 'explicit';
}

function listFor(
  cfg: PolicyRecord,
  direction: 'inbound' | 'outbound',
): ResolvedPolicyBinding[] {
  return direction === 'outbound' ? cfg.outbound : cfg.inbound;
}

/**
 * The `'llm'` filter under one rule. Under `'broad'` it warns about the
 * bindings that reach this leg only by being `'all'`/unscoped, then narrows
 * to the leg, keeping the warning next to the filter it describes.
 * Evaluation defaults, including the omitted failBehavior default, belong to
 * the shared evaluator. Private: callers never choose the rule.
 */
function selectLlmBindings(
  agentId: string,
  direction: 'inbound' | 'outbound',
  bindings: ResolvedPolicyBinding[],
  rule: ModelTrafficSelection,
): ResolvedPolicyBinding[] {
  if (rule === 'explicit') {
    return filterByScope(bindings, 'llm', { explicitOnly: true });
  }
  warnImplicitLlmCoverage(agentId, direction, bindings);
  return filterByScope(bindings, 'llm');
}

/**
 * The bindings that govern this agent's model traffic in one direction.
 * The table's rule for the record applies only when `identity` is
 * `'verified'`; otherwise the stricter rule. `cfg` is what `getAgentPolicies`
 * returned for `agentId`; null selects nothing.
 */
export function selectModelTrafficBindings(
  agentId: string,
  direction: 'inbound' | 'outbound',
  cfg: PolicyRecord | null | undefined,
  identity: AgentIdentity,
): ResolvedPolicyBinding[] {
  if (!cfg) return [];
  const rule =
    identity === 'verified'
      ? modelTrafficSelectionFor(cfg)
      : STRICTER_MODEL_TRAFFIC_SELECTION;
  return selectLlmBindings(agentId, direction, listFor(cfg, direction), rule);
}

/**
 * The egress inspection route's selection: model traffic by the agent's rule
 * (as the gateway selects it), the egress legs by their own scope only.
 */
export function selectInspectionBindings(
  agentId: string,
  cfg: PolicyRecord,
  scope: ContentScope,
  direction: 'inbound' | 'outbound',
  identity: AgentIdentity,
): ResolvedPolicyBinding[] {
  if (scope === 'llm') {
    return selectModelTrafficBindings(agentId, direction, cfg, identity);
  }
  return filterByScope(listFor(cfg, direction), scope);
}

/**
 * `/v1/content/evaluate`'s own selection, every scope: only bindings that
 * name the scope. Its `'llm'` rule predates the per-agent rule and is kept
 * for that route's caller (#1438); it forwards nothing, so it is no way past
 * the gateway. Only that route calls this; a source test holds it to that.
 */
export function selectEvaluateRouteBindings(
  cfg: PolicyRecord,
  scope: ContentScope,
  direction: 'inbound' | 'outbound',
): ResolvedPolicyBinding[] {
  return filterByScope(listFor(cfg, direction), scope, { explicitOnly: true });
}
