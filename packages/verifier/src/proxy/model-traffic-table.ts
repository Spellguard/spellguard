// SPDX-License-Identifier: Apache-2.0

/**
 * The data behind the model-traffic rule (`model-traffic-selection.ts`): each
 * framework's agent type, and each agent type's rule. Data only, so the rule
 * itself takes no argument that could choose it.
 *
 * - `'broad'`: bindings scoped `'llm'`, `'all'` or unscoped (#470).
 * - `'explicit'`: only bindings scoped exactly `'llm'`.
 */

/** How the bindings that govern model traffic are chosen. */
export type ModelTrafficSelection = 'broad' | 'explicit';

/** The agent types the selection tells apart. */
export type ModelTrafficAgentType = 'coding_agent' | 'other_agent';

/**
 * Each canonical framework slug (the control plane's list; a test keeps the
 * two in step) and its agent type. A slug that is not here is of unknown
 * type, and gets the stricter rule.
 */
export const AGENT_TYPE_BY_FRAMEWORK: Readonly<
  Record<string, ModelTrafficAgentType>
> = Object.freeze({
  claude_code: 'coding_agent',
  codex: 'coding_agent',
  openclaw: 'other_agent',
  hermes: 'other_agent',
});

/**
 * The one table from agent type to rule. Every type has `'broad'`, the rule
 * the gateway has always applied. Setting a type to `'explicit'` limits that
 * type's model traffic to bindings scoped `'llm'`, so it needs default
 * policies bound to `'llm'` to keep the traffic checked at all.
 */
export const MODEL_TRAFFIC_SELECTION_BY_AGENT_TYPE: Readonly<
  Record<ModelTrafficAgentType, ModelTrafficSelection>
> = Object.freeze({
  coding_agent: 'broad',
  other_agent: 'broad',
});
