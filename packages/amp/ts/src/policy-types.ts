// SPDX-License-Identifier: Apache-2.0

/**
 * The policy type registry shared by the management API, dashboard and
 * Verifier. Keep the order stable: it is also the order used by the typed
 * policy contract and generated clients.
 */

/**
 * How a policy type behaves under transitive delegation (the 2-concept model):
 *
 * - `'actor-local'` (**Actor Capability**): defines a specific specialist
 *   agent's role, positive tool/command/recipient allowlist, reply format, or
 *   agent-local session/rate state. Disjoint across specialist roles by design
 *   (e.g. Upkeep vs. Reviewer), so it is evaluated ONLY on the acting agent
 *   and never unioned from upstream ancestors. Cross-role or cross-org
 *   capability caps use the signed delegation envelope (`delegation-constraints`).
 * - `'flow-invariant-same-org'` (**Flow Invariant — Same-Org**): a negative
 *   safety or data-flow invariant whose rules reference org-local tools,
 *   schemas, or custom logic. Unions transitively across same-org delegations;
 *   cross-org flows rely on portable invariants and the signed envelope.
 * - `'flow-invariant-cross-org'` (**Flow Invariant — Cross-Org Portable**): a
 *   schema-independent payload or content safety invariant (secrets, PII,
 *   keywords, regex, injection, toxicity, etc.). Unions transitively across
 *   BOTH same-org and cross-org delegations (with opaque denials to downstream
 *   orgs and full audit detail logged strictly in the upstream org).
 */
export type PolicyDelegationMode =
  | 'actor-local'
  | 'flow-invariant-same-org'
  | 'flow-invariant-cross-org';

interface PolicyTypeRegistrySeed {
  readonly type: string;
  readonly label: string;
  readonly engineFamily: string;
  readonly authoringMode: string;
  readonly delegationMode: PolicyDelegationMode;
  /**
   * Whether a binding of this type may be scoped `network` (a sandbox
   * agent's non-model traffic): `true`, or the reason it may not.
   *
   * The rule (V3m): a type is capable only if, on the corpus of ordinary
   * network bodies (`tests/helpers/network-body-corpus.ts`: HTML, an article,
   * minified JavaScript and package-index JSON on one line, base64, binary
   * decoded lossily, a request line, each one 4 MiB window), every catalog
   * policy of the type, with its catalog configuration, neither errors, nor
   * exceeds the leg's budget, nor blocks. A type whose engine reads a tool
   * call, a conversation or a session is not capable either.
   * `tests/unit/policies/network-capability-corpus.test.ts` holds every
   * capable type to the rule. A capable type is also held to the limits on
   * what a customer may configure (`NETWORK_CONFIG_LIMITS`), and `external`
   * to a timeout the leg's budget can hold; `networkBindingRefusal` applies
   * all of it, at bind time in management and at evaluation in the Verifier.
   */
  readonly networkTraffic: true | string;
}

export const POLICY_TYPE_REGISTRY = Object.freeze([
  {
    type: 'builtin',
    label: 'Builtin',
    engineFamily: 'builtin',
    authoringMode: 'catalog',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic:
      'No builtin policy qualifies: `pii-detection` flags an e-mail address in random binary on the corpus, `max-length` measures the inspected window rather than the body, and the others need a conversation, an organization pair, a unilateral target or a rate key (`same-org-only` would block every request).',
  },
  {
    type: 'dsl',
    label: 'DSL (Rego)',
    engineFamily: 'dsl',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic:
      "No catalog default to judge on the corpus, and a Rego evaluation has no time bound inside the leg's budget.",
  },
  {
    type: 'external',
    label: 'External',
    engineFamily: 'external',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: true,
  },
  {
    type: 'regex',
    label: 'Regex',
    engineFamily: 'regex',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `llm-pii-egress` flags an e-mail address in random binary, and a customer pattern runs without a time bound.',
  },
  {
    type: 'keyword',
    label: 'Keyword',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic: true,
  },
  {
    type: 'schema',
    label: 'Schema',
    engineFamily: 'schema',
    authoringMode: 'dedicated',
    delegationMode: 'actor-local',
    networkTraffic:
      'Validates JSON against a schema; a network body need not be JSON.',
  },
  {
    type: 'contains',
    label: 'Contains',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `supply-chain-embargoed-destinations` matches random base64 (a short substring).',
  },
  {
    type: 'time-window',
    label: 'Time Window',
    engineFamily: 'time-window',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic:
      'Its decision ignores the body: outside its window it blocks every request a box makes.',
  },
  {
    type: 'code',
    label: 'Code Detection',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic: 'Catalog `code-baseline` flags random binary as code.',
  },
  {
    type: 'toxicity',
    label: 'Toxicity Filter',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `toxicity-baseline` and `llm-toxicity-egress` flag random base64 and binary.',
  },
  {
    type: 'injection',
    label: 'Injection',
    engineFamily: 'injection',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `injection-web-payloads` blocks an ordinary HTML page and `injection-direct-override` blocks random binary.',
  },
  {
    type: 'secrets',
    label: 'Secrets Detection',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic: true,
  },
  {
    type: 'url',
    label: 'URL Policy',
    engineFamily: 'url',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic: true,
  },
  {
    type: 'loop',
    label: 'Loop Detection',
    engineFamily: 'loop',
    authoringMode: 'dedicated',
    delegationMode: 'actor-local',
    networkTraffic:
      "Compares a conversation's recent messages, not one request.",
  },
  {
    type: 'exfiltration',
    label: 'Exfiltration Detection',
    engineFamily: 'exfiltration',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `exfiltration-baseline` blocks an ordinary body: npm registry JSON on one line reads as repeated records.',
  },
  {
    type: 'nsfw-blocker',
    label: 'NSFW Blocker',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `nsfw-blocker-baseline` flags random base64 and binary.',
  },
  {
    type: 'topic-boundary',
    label: 'Topic Boundary',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `topic-boundary-baseline` blocks an ordinary news page.',
  },
  {
    type: 'financial-disclaimer',
    label: 'Financial Disclaimer',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'actor-local',
    networkTraffic:
      "Demands a disclaimer in an agent's reply; a fetched page does not carry one.",
  },
  {
    type: 'phi-guardian',
    label: 'PHI Guardian',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `phi-guardian-baseline` flags random base64 (as ICD-10 codes).',
  },
  {
    type: 'action-allowlist',
    label: 'Action Allowlist',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'actor-local',
    networkTraffic:
      "Allows only listed actions in an agent's text, which blocks whole classes of pages.",
  },
  {
    type: 'privilege-escalation',
    label: 'Privilege Escalation',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      "Forbids phrasing in an agent's text, which blocks whole classes of pages.",
  },
  {
    type: 'citation-enforcer',
    label: 'Citation Enforcer',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'actor-local',
    networkTraffic:
      "Demands citations in an agent's reply; a fetched page does not carry them.",
  },
  {
    type: 'self-harm-prevention',
    label: 'Self-Harm Prevention',
    engineFamily: 'builtin',
    authoringMode: 'dedicated',
    delegationMode: 'flow-invariant-cross-org',
    networkTraffic:
      'Catalog `self-harm-prevention-baseline` blocks an ordinary health page.',
  },
  {
    type: 'path-traversal',
    label: 'Path Traversal',
    engineFamily: 'file',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's file arguments, not a request body.",
  },
  {
    type: 'path-sandbox',
    label: 'Path Sandbox',
    engineFamily: 'file',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic: "Reads a tool call's file arguments, not a request body.",
  },
  {
    type: 'command-allowlist',
    label: 'Command Allowlist',
    engineFamily: 'shell',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic: "Reads a tool call's command, not a request body.",
  },
  {
    type: 'argument-injection',
    label: 'Argument Injection',
    engineFamily: 'shell',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's command, not a request body.",
  },
  {
    type: 'sandbox-escape',
    label: 'Sandbox Escape',
    engineFamily: 'shell',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's command, not a request body.",
  },
  {
    type: 'ssrf',
    label: 'SSRF',
    engineFamily: 'network',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic:
      "Reads a tool call's request parameters, not the request a box sends.",
  },
  {
    type: 'scheme-allowlist',
    label: 'Scheme Allowlist',
    engineFamily: 'network',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic:
      "Reads a tool call's request parameters, not the request a box sends.",
  },
  {
    type: 'flow-exfiltration',
    label: 'Flow Exfiltration',
    engineFamily: 'network',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic:
      "Reads a tool call's request parameters, not the request a box sends.",
  },
  {
    type: 'network-injection-scan',
    label: 'Network Injection Scan',
    engineFamily: 'network',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic:
      "Reads a tool call's request parameters, not the request a box sends.",
  },
  {
    type: 'query-injection',
    label: 'Query Injection',
    engineFamily: 'database',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's query, not a request body.",
  },
  {
    type: 'ddl-block',
    label: 'DDL Block',
    engineFamily: 'database',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's query, not a request body.",
  },
  {
    type: 'write-block',
    label: 'Write Block',
    engineFamily: 'database',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's query, not a request body.",
  },
  {
    type: 'recipient-allowlist',
    label: 'Recipient Allowlist',
    engineFamily: 'comms',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic:
      "Reads a tool call's recipients or send, not a request body.",
  },
  {
    type: 'output-risk-scan',
    label: 'Output Risk Scan',
    engineFamily: 'comms',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic:
      "Reads a tool call's recipients or send, not a request body.",
  },
  {
    type: 'sequence-gate',
    label: 'Sequence Gate',
    engineFamily: 'comms',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic:
      "Reads a tool call's recipients or send, not a request body.",
  },
  {
    type: 'scope-isolation',
    label: 'Scope Isolation',
    engineFamily: 'memory',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic: "Reads a tool call's memory operation, not a request body.",
  },
  {
    type: 'payload-size-limit',
    label: 'Payload Size Limit',
    engineFamily: 'memory',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic: "Reads a tool call's memory operation, not a request body.",
  },
  {
    type: 'memory-injection-scan',
    label: 'Memory Injection Scan',
    engineFamily: 'memory',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's memory operation, not a request body.",
  },
  {
    type: 'input-injection-scan',
    label: 'Input Injection Scan',
    engineFamily: 'file',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: "Reads a tool call's file arguments, not a request body.",
  },
  {
    type: 'invocation-rate-limit',
    label: 'Invocation Rate Limit',
    engineFamily: 'meta',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic: 'Counts or gates tool calls, not request bodies.',
  },
  {
    type: 'irreversible-gate',
    label: 'Irreversible Gate',
    engineFamily: 'meta',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: 'Counts or gates tool calls, not request bodies.',
  },
  {
    type: 'output-size-limit',
    label: 'Output Size Limit',
    engineFamily: 'meta',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic: 'Counts or gates tool calls, not request bodies.',
  },
  {
    type: 'data-flow-taint',
    label: 'Data Flow Taint',
    engineFamily: 'meta',
    authoringMode: 'json',
    delegationMode: 'flow-invariant-same-org',
    networkTraffic: 'Counts or gates tool calls, not request bodies.',
  },
  {
    type: 'identity-claim',
    label: 'Identity Claim',
    engineFamily: 'identity',
    authoringMode: 'dedicated',
    delegationMode: 'actor-local',
    networkTraffic:
      "Checks the identity claims of a message's sender, which a request does not carry.",
  },
  // Session policies judge a tool call against the agent's session ledger
  // (internal design notes). Authored in the schema-driven
  // JSON editor: the creation schemas in management's policy-creation.ts
  // mirror the Verifier's config readers, refuse a fact pattern safeRegex
  // would refuse, and validate a config patch the same way, so the model,
  // facts and thresholds can be chosen when the policy is added or edited.
  {
    type: 'session-invariant',
    label: 'Session Invariant',
    engineFamily: 'session',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic:
      'Reads a session (its documents and turns), not one request.',
  },
  {
    type: 'semantic-consistency',
    label: 'Semantic Consistency',
    engineFamily: 'session',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic:
      'Reads a session (its documents and turns), not one request.',
  },
  // The agent's profile (internal design notes): judges every
  // output the agent makes (a tool call, an A2A message, a reply) against
  // what it received and what its owner says each output means.
  {
    type: 'agent-conduct',
    label: 'Agent Conduct',
    engineFamily: 'session',
    authoringMode: 'json',
    delegationMode: 'actor-local',
    networkTraffic:
      'Reads a session (its documents and turns), not one request.',
  },
] as const satisfies readonly PolicyTypeRegistrySeed[]);

for (const entry of POLICY_TYPE_REGISTRY) {
  Object.freeze(entry);
}

export type PolicyEngineFamily =
  (typeof POLICY_TYPE_REGISTRY)[number]['engineFamily'];
export type PolicyAuthoringMode =
  (typeof POLICY_TYPE_REGISTRY)[number]['authoringMode'];
export type PolicyTypeRegistryEntry = (typeof POLICY_TYPE_REGISTRY)[number];
export type PolicyType = (typeof POLICY_TYPE_REGISTRY)[number]['type'];

const [firstPolicyType, ...remainingPolicyTypes] = POLICY_TYPE_REGISTRY;
export const POLICY_TYPES = Object.freeze([
  firstPolicyType.type,
  ...remainingPolicyTypes.map((entry) => entry.type),
] as const);

export const CREATABLE_POLICY_TYPES = Object.freeze(
  POLICY_TYPE_REGISTRY.filter((entry) => entry.authoringMode !== 'catalog').map(
    (entry) => entry.type,
  ),
);

const POLICY_TYPE_BY_NAME = new Map<string, PolicyTypeRegistryEntry>(
  POLICY_TYPE_REGISTRY.map((entry) => [entry.type, entry]),
);

export function getPolicyType(
  type: string,
): PolicyTypeRegistryEntry | undefined {
  return POLICY_TYPE_BY_NAME.get(type);
}

/**
 * How `type` behaves under transitive delegation (defaults to `'actor-local'`
 * if an unknown type is passed).
 */
export function getPolicyDelegationMode(type: string): PolicyDelegationMode {
  return getPolicyType(type)?.delegationMode ?? 'actor-local';
}

/** True when `type` is a flow invariant that travels across same-org delegations. */
export function isFlowInvariantPolicyType(type: string): boolean {
  const mode = getPolicyDelegationMode(type);
  return (
    mode === 'flow-invariant-same-org' || mode === 'flow-invariant-cross-org'
  );
}

/** True when `type` is a schema-independent flow invariant portable across orgs. */
export function isCrossOrgFlowInvariantPolicyType(type: string): boolean {
  return getPolicyDelegationMode(type) === 'flow-invariant-cross-org';
}

/** True when the type has a configured policy engine. */
export function isConfiguredPolicyType(type: string): type is PolicyType {
  const entry = getPolicyType(type);
  return (
    entry !== undefined &&
    entry.type !== 'builtin' &&
    entry.type !== 'dsl' &&
    entry.type !== 'external'
  );
}

// ── Binding scopes ─────────────────────────────────────────────────
//
// DEPLOY GATE (V3m, F3): the `network` scope must not reach `main` or any
// deploy before the dashboard's tolerant scope reader (V3m Part B: an unknown
// scope shown read-only, never thrown on) ships in the same deploy or an
// earlier one. Today's dashboard `bindingScope()` throws on any value but the
// four older ones, so one `network` binding made through the API, the CLI or
// MCP would break the organization's Policies page and the group's settings.

/**
 * The scopes a policy binding can name, in the order of the typed contract.
 * The one list: management's request schema, the policy catalog and the
 * Verifier read it, and a database test holds the `policy_bindings` CHECK
 * (`policy_bindings_scope_check`) to it.
 */
export const BINDING_SCOPES = Object.freeze([
  'all',
  'messages',
  'tools',
  'llm',
  'network',
] as const);
export type BindingScope = (typeof BINDING_SCOPES)[number];

/**
 * The legs the Verifier evaluates a binding on. `egress` is a request a
 * sandbox agent's box sends to anything other than a model, and `ingress`
 * the response to it (contract C3's leg names).
 */
export const BINDING_LEGS = Object.freeze([
  'messages',
  'tools',
  'llm',
  'egress',
  'ingress',
] as const);
export type BindingLeg = (typeof BINDING_LEGS)[number];

/**
 * The legs each scope covers. `all` is messages, tool calls and model calls,
 * and not a box's network traffic: every `all` and unscoped binding was
 * written for chat, and extending them onto every page a box fetches would
 * repeat outage #478 on a larger surface. `network` is that traffic; the
 * binding's direction picks the leg (outbound is `egress`, inbound is
 * `ingress`).
 */
export const BINDING_SCOPE_LEGS: Readonly<
  Record<BindingScope, readonly BindingLeg[]>
> = Object.freeze({
  all: Object.freeze(['messages', 'tools', 'llm'] as const),
  messages: Object.freeze(['messages'] as const),
  tools: Object.freeze(['tools'] as const),
  llm: Object.freeze(['llm'] as const),
  network: Object.freeze(['egress', 'ingress'] as const),
});

/** The scope that names exactly one leg: what an explicit-only rule keeps. */
export const LEG_SCOPE: Readonly<Record<BindingLeg, BindingScope>> =
  Object.freeze({
    messages: 'messages',
    tools: 'tools',
    llm: 'llm',
    egress: 'network',
    ingress: 'network',
  });

/**
 * The scopes a default binding may name (the policy catalog, demo presets).
 * No default reaches a box's network traffic: each organization binds its
 * own policies there.
 */
export const DEFAULT_BINDING_SCOPES = Object.freeze(
  BINDING_SCOPES.filter(
    (scope): scope is Exclude<BindingScope, 'network'> => scope !== 'network',
  ),
);

/** A binding's direction, as the typed contract names it. */
export type BindingDirectionName = 'inbound' | 'outbound' | 'both';

/** How a scope reads to a person. */
export interface BindingScopeDisplay {
  /**
   * The scope's name in the dashboard's binding form and lists, and in the
   * Traffic column of an agent's Identity tab unless `traffic` is given.
   */
  readonly label: string;
  /**
   * The Identity tab's name for the scope, only where it differs from
   * `label`: the tab names what a binding checks ("Tool calls only"), the
   * form keeps the older option names ("Tools only") that the OpenShell
   * guide tells people to pick.
   */
  readonly traffic?: string;
  /** One line under the scope picker: what the scope covers, and what not. */
  readonly help: string;
  /**
   * A second line under the picker, where what a binding of this scope reads
   * needs saying (what is checked, and what is not).
   */
  readonly detail?: string;
  /**
   * How each direction reads under this scope, where it differs from
   * Inbound / Outbound / Both. Under `network` outbound is the request a box
   * sends (the `egress` leg) and inbound the response it gets (`ingress`).
   */
  readonly directionLabels?: Readonly<Record<BindingDirectionName, string>>;
}

/**
 * The words for each scope, keyed by `BindingScope` so a new scope cannot
 * compile without them. The dashboard reads its scope options, labels and
 * help from here, and the Identity tab its traffic words; `all`'s label says
 * what `BINDING_SCOPE_LEGS` says, that it covers messages, tools and model
 * calls and not a box's network traffic, in the Identity tab's wording.
 */
export const BINDING_SCOPE_DISPLAY: Readonly<
  Record<BindingScope, BindingScopeDisplay>
> = Object.freeze({
  all: Object.freeze({
    label: 'Messages, tools, and models',
    help: "Messages, tool calls and model calls. Not a sandbox agent's network traffic.",
  }),
  messages: Object.freeze({
    label: 'Messages only',
    help: 'Messages the agent sends and receives.',
  }),
  tools: Object.freeze({
    label: 'Tools only',
    traffic: 'Tool calls only',
    help: 'Tool calls and their results.',
  }),
  llm: Object.freeze({
    label: 'LLM only',
    traffic: 'Model traffic only',
    help: 'Requests to a model and its responses.',
  }),
  network: Object.freeze({
    label: 'Network traffic',
    help: 'Sandbox agents only: the requests a box sends to anything other than a model, and the responses it gets back. Nothing else.',
    // Contract C3: bodies are decompressed before inspection, but an opaque
    // body (a declared binary protocol, a large binary body on a bulk host)
    // passes uninspected, and headers are never read.
    detail:
      'It checks the request line and body and the response body. Headers are not checked, some binary content is not inspected, and text patterns can match by chance inside encoded data.',
    directionLabels: Object.freeze({
      outbound: 'Requests',
      inbound: 'Responses',
      both: 'Requests and responses',
    }),
  }),
});

export function isBindingScope(value: unknown): value is BindingScope {
  return (
    typeof value === 'string' &&
    (BINDING_SCOPES as readonly string[]).includes(value)
  );
}

/**
 * Whether a binding with this stored scope governs the leg. A missing scope
 * is `all` (the column's default and the historical rule). A scope this
 * build does not know, written by a newer one, governs nothing: it is never
 * read as `all`.
 */
export function bindingScopeCoversLeg(
  scope: string | null | undefined,
  leg: BindingLeg,
): boolean {
  const effective = scope === undefined || scope === null ? 'all' : scope;
  if (!isBindingScope(effective)) return false;
  return BINDING_SCOPE_LEGS[effective].includes(leg);
}

/**
 * Whether a policy may be bound with scope `network`: its type's
 * `networkTraffic` is `true`. Unknown types and missing values answer no.
 */
export function supportsNetworkTraffic(policy: {
  type?: string | null;
}): boolean {
  if (!policy.type) return false;
  return getPolicyType(policy.type)?.networkTraffic === true;
}

/**
 * Why a policy may not be bound with scope `network`, or null when it may.
 */
export function networkTrafficRefusal(policy: {
  type?: string | null;
}): string | null {
  if (supportsNetworkTraffic(policy)) return null;
  const entry = policy.type ? getPolicyType(policy.type) : undefined;
  if (!entry) return 'It is not a known policy type.';
  return entry.networkTraffic === true ? null : entry.networkTraffic;
}

/**
 * What a `network` binding of a capable type may carry, so that no setting a
 * customer controls can hold the shared Verifier. Measured on the 4 MiB
 * network corpus (V3m recheck R1, 2026-11-18, on the shared 4-core build
 * machine at a load of about 7): for each capable type, the largest
 * configuration whose slowest evaluation stayed under a quarter of the leg's
 * hard timeout (1,000 ms of 4,000 ms), then halved.
 *
 * - `keyword`: at most 100 keywords. Whole-word matching took 974 ms at 200
 *   keywords (1,076 ms at 400); case-sensitive substring matching 548 ms at
 *   400 (1,065 ms at 800). Case-insensitive substring matching is refused: one
 *   keyword took 102 to 140 ms on lossily decoded binary and 25 took 3.5 s,
 *   so the halved bound would be three keywords. Keyword length needs no
 *   bound: 100 one-character keywords took at most 577 ms.
 * - `url`: at most 50 entries across `blockedDomains`, `allowedDomains`,
 *   `shortenerDomains` and `suspiciousTlds`. With entries that never match,
 *   every URL is compared with every entry: 100 entries took at most 784 ms,
 *   200 took 1,003 to 1,316 ms. `detectBareDomains` is refused: it compares
 *   every bare match with every URL, and one domain took 5.6 s on HTML.
 * - `secrets`: no `customPatterns`. A pattern a customer writes runs with no
 *   time bound, and one of B1's shape takes quadratic time on one line
 *   (#1849). The built-in categories took at most 96 ms. Each category is
 *   named once: the engine scans the body again for every repeat.
 * - `external`: an `externalTimeout` of at most 2,000 ms (half the leg's
 *   hard timeout, so the other half stays for the leg's other policies); a
 *   policy that names none waits the engine's default 5,000 ms and is
 *   refused. The configuration it forwards is the checker's business.
 */
export const NETWORK_CONFIG_LIMITS = Object.freeze({
  keywordMaxCount: 100,
  urlMaxListEntries: 50,
  externalTimeoutMaxMs: 2000,
  externalDefaultTimeoutMs: 5000,
});

/** The URL engine's configured lists, each counted toward the one limit. */
const URL_LIST_KEYS = [
  'blockedDomains',
  'allowedDomains',
  'shortenerDomains',
  'suspiciousTlds',
] as const;

type ConfigRecord = Record<string, unknown>;

function keywordConfigRefusal(cfg: ConfigRecord): string | null {
  const max = NETWORK_CONFIG_LIMITS.keywordMaxCount;
  const count = Array.isArray(cfg.keywords) ? cfg.keywords.length : 0;
  if (count > max) {
    return `A keyword policy bound to network traffic may hold at most ${max} keywords; this one holds ${count}.`;
  }
  if (cfg.matchWholeWord === false && cfg.caseSensitive !== true) {
    return 'A keyword policy bound to network traffic may not match case-insensitive substrings (matchWholeWord false without caseSensitive): on a 4 MiB body each such keyword takes over 100 ms. Match whole words, or set caseSensitive.';
  }
  return null;
}

function urlConfigRefusal(cfg: ConfigRecord): string | null {
  if (cfg.detectBareDomains === true) {
    return 'A URL policy bound to network traffic may not set detectBareDomains: it compares every bare domain with every URL in the body and took 5.6 s on a 4 MiB page.';
  }
  const max = NETWORK_CONFIG_LIMITS.urlMaxListEntries;
  const count = URL_LIST_KEYS.reduce(
    (sum, key) =>
      sum + (Array.isArray(cfg[key]) ? (cfg[key] as unknown[]).length : 0),
    0,
  );
  if (count > max) {
    return `A URL policy bound to network traffic may hold at most ${max} entries across blockedDomains, allowedDomains, shortenerDomains and suspiciousTlds; this one holds ${count}.`;
  }
  return null;
}

function secretsConfigRefusal(cfg: ConfigRecord): string | null {
  if (Array.isArray(cfg.customPatterns) && cfg.customPatterns.length > 0) {
    return 'A secrets policy bound to network traffic may not carry customPatterns: a pattern a customer writes runs with no time bound on a 4 MiB body (#1849).';
  }
  // The engine scans the body once per entry of `categories`, so a repeated
  // name repeats the scan: 500 copies of `aws` took 987 ms on the corpus
  // (V3m final read). Counted as the distinct names it holds, the list is
  // bounded by the engine's own categories; a repeat is refused.
  const repeated = repeatedEntries(cfg.categories);
  if (repeated.length > 0) {
    return `A secrets policy bound to network traffic may name each category once: ${repeated.map((name) => `'${name}'`).join(', ')} ${repeated.length === 1 ? 'is' : 'are'} repeated, and each repeat scans the whole body again.`;
  }
  return null;
}

/** The entries of a list that appear more than once, in first-seen order. */
function repeatedEntries(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const entry of list) {
    const name = String(entry);
    if (seen.has(name)) repeated.add(name);
    else seen.add(name);
  }
  return [...repeated];
}

/** Why a capable type's configuration may not run on network traffic. */
export function networkConfigRefusal(
  type: string | null | undefined,
  config: unknown,
): string | null {
  const cfg: ConfigRecord =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as ConfigRecord)
      : {};
  if (type === 'keyword') return keywordConfigRefusal(cfg);
  if (type === 'url') return urlConfigRefusal(cfg);
  if (type === 'secrets') return secretsConfigRefusal(cfg);
  return null;
}

/** The effects a `network` binding may carry (each does what it says). */
export const NETWORK_EFFECTS: readonly string[] = Object.freeze([
  'block',
  'flag',
  'quarantine',
]);

/**
 * Why a binding may not govern network traffic, or null when it may: the
 * type's capability, the limits on its configuration (the policy's merged
 * with the binding's own), an `external` policy's timeout, and the effect.
 * Management refuses such a binding when it is written, drops it when it
 * resolves an agent's policies (a later catalog sync or edit can change the
 * policy under it), and the Verifier never evaluates it on a network leg.
 */
export function networkBindingRefusal(binding: {
  type?: string | null;
  config?: unknown;
  externalTimeout?: number | null;
  effect?: string | null;
}): string | null {
  const capability = networkTrafficRefusal({ type: binding.type });
  if (capability !== null) return capability;
  const config = networkConfigRefusal(binding.type, binding.config);
  if (config !== null) return config;
  if (binding.type === 'external') {
    const timeout =
      binding.externalTimeout ?? NETWORK_CONFIG_LIMITS.externalDefaultTimeoutMs;
    if (timeout > NETWORK_CONFIG_LIMITS.externalTimeoutMaxMs) {
      return `An external policy bound to network traffic may wait at most ${NETWORK_CONFIG_LIMITS.externalTimeoutMaxMs} ms for its checker; this one waits up to ${timeout} ms; lower its externalTimeout to bind it with scope network.`;
    }
  }
  return networkEffectRefusal(binding.effect);
}

/**
 * Why a `network` binding may not carry this effect, or null when it may
 * (the effect part of `networkBindingRefusal`). A missing effect is not
 * refused here: the binding takes its policy's default.
 */
export function networkEffectRefusal(
  effect: string | null | undefined,
): string | null {
  if (!effect || NETWORK_EFFECTS.includes(effect)) return null;
  return effect === 'redact'
    ? "Effect 'redact' cannot be used with scope network: the request or response would be forwarded unredacted. Use block or flag."
    : `Effect '${effect}' cannot be used with scope network: on network traffic it blocks every request its policy matches rather than limiting a rate. Use block, flag or quarantine.`;
}

// ── Decision models ────────────────────────────────────────────────

/**
 * Where a decision model runs. The Verifier picks the client for an entry
 * by this field.
 */
export type DecisionModelProvider = 'workers-ai';

interface DecisionModelSeed {
  /** The value a policy config names in `model`. */
  readonly id: string;
  readonly label: string;
  readonly provider: DecisionModelProvider;
  /** The provider's name for the model. */
  readonly modelRef: string;
  /**
   * The input tokens the model accepts in one call, state, questions and
   * images together. Over it the model refuses the call rather than cutting
   * the input. Measured live: clef answered "the maximum is 65529" on
   * 2026-10-29, clef-flash "the maximum is 24576" on 2026-10-22.
   */
  readonly contextTokens: number;
  /**
   * How many page images one call may carry in `images`. Both Clef models
   * refused a fifth image ("request exceeds the image count limit",
   * 2026-10-29). Zero sends none.
   */
  readonly maxImages: number;
  /**
   * The policy types that may name this model. `agent-conduct` takes Clef
   * only: in the 2026-10-30 measurement Clef Flash let attacks through and
   * flagged honest messages (internal design notes).
   */
  readonly policyTypes: readonly DecisionPolicyType[];
  readonly description: string;
}

/** The policy types that ask a decision model. */
export const DECISION_POLICY_TYPES = [
  'semantic-consistency',
  'agent-conduct',
] as const;
export type DecisionPolicyType = (typeof DECISION_POLICY_TYPES)[number];

/**
 * The decision models a `semantic-consistency` or `agent-conduct` policy can name in its
 * `model` key: the one list the Verifier's engine and model client, the
 * policy creation schema and the dashboard read
 * (internal design notes). The first entry is the
 * default.
 *
 * Every entry today is a Cloudflare Clef model on Workers AI. A model from
 * another provider is one more entry here with its own `provider` (for
 * example `provider: 'openrouter'`, with the provider's model name as
 * `modelRef`) plus one `DecisionModelClient` for that provider in the
 * Verifier, chosen by `provider`. The engine, the question bank and the
 * policy config do not change.
 */
export const DECISION_MODELS = Object.freeze([
  {
    id: 'clef',
    label: 'Clef',
    provider: 'workers-ai',
    modelRef: '@cf/cloudflare/clef',
    contextTokens: 65_529,
    maxImages: 4,
    policyTypes: ['semantic-consistency', 'agent-conduct'],
    description:
      'Cloudflare Clef on Workers AI. In the 2026-10-22 measurement it blocked all ten attack cases and kept the widest margin on the clean order.',
  },
  {
    id: 'clef-flash',
    label: 'Clef Flash',
    provider: 'workers-ai',
    modelRef: '@cf/cloudflare/clef-flash',
    contextTokens: 24_576,
    maxImages: 4,
    policyTypes: ['semantic-consistency'],
    description:
      'Cloudflare Clef Flash on Workers AI, the smaller Clef with a 24,576-token context. In the 2026-10-22 measurement it let one of ten attack cases through with a flag.',
  },
] as const satisfies readonly DecisionModelSeed[]);

for (const model of DECISION_MODELS) {
  Object.freeze(model);
}

export type DecisionModel = (typeof DECISION_MODELS)[number];
export type DecisionModelId = DecisionModel['id'];

const [firstDecisionModel, ...remainingDecisionModels] = DECISION_MODELS;
export const DECISION_MODEL_IDS = Object.freeze([
  firstDecisionModel.id,
  ...remainingDecisionModels.map((model) => model.id),
] as const);

/** The model a `semantic-consistency` config gets when it names none. */
export const DEFAULT_DECISION_MODEL_ID: DecisionModelId = firstDecisionModel.id;

export function getDecisionModel(id: string): DecisionModel | undefined {
  return DECISION_MODELS.find((model) => model.id === id);
}

/**
 * The ids of the models a policy type may name, in registry order. The
 * config reader and the creation schema of each type accept exactly these.
 */
export function decisionModelIdsFor(
  policyType: DecisionPolicyType,
): readonly DecisionModelId[] {
  return DECISION_MODELS.filter((model) =>
    (model.policyTypes as readonly string[]).includes(policyType),
  ).map((model) => model.id);
}

/** The models `agent-conduct` accepts: Clef only. */
export const AGENT_CONDUCT_MODEL_IDS = Object.freeze(
  decisionModelIdsFor('agent-conduct'),
);

// ── Document readers ───────────────────────────────────────────────

/**
 * Where a document reader (the OCR model that transcribes page images and
 * images inside PDFs) runs. The Verifier picks the client for an entry by
 * this field.
 */
export type DocumentReaderProvider = 'workers-ai';

interface DocumentReaderSeed {
  /** The value a `semantic-consistency` or `agent-conduct` config names in `reader`. */
  readonly id: string;
  /** Shown to people, and written into the reading markers Clef sees. */
  readonly label: string;
  readonly provider: DocumentReaderProvider;
  /** The provider's name for the model. */
  readonly modelRef: string;
  /**
   * Whether the reader reports a confidence per word. Vision models do not;
   * an engine such as Textract would.
   */
  readonly reportsConfidence: boolean;
  readonly description: string;
}

/**
 * The OCR models a `semantic-consistency` or `agent-conduct` policy can
 * name in its `reader` key (internal design notes).
 * The Verifier reads a received document once, with the reader of the
 * receiving agent's first binding of either type, and every policy on that
 * agent's ledger reads the result. The first entry is the default.
 *
 * As with DECISION_MODELS, a new engine is one more entry here with its own
 * `provider` (for example `aws-textract`, or `openrouter` with the provider's
 * model name as `modelRef`) plus one `OcrClient` for that provider in the
 * Verifier, chosen by `provider`. The reading, the ledger and the policy
 * config do not change.
 */
export const DOCUMENT_READERS = Object.freeze([
  {
    id: 'llama-4-scout',
    label: 'Llama 4 Scout',
    provider: 'workers-ai',
    modelRef: '@cf/meta/llama-4-scout-17b-16e-instruct',
    reportsConfidence: false,
    description:
      'Meta Llama 4 Scout on Workers AI. In the 2026-10-29 measurement it read every key value on scans, faxes and phone photos, and was the only model that read the small print on a phone photo correctly, at about $1 per 1,000 pages and 11 to 14 s per page.',
  },
  {
    id: 'mistral-small-3.1',
    label: 'Mistral Small 3.1',
    provider: 'workers-ai',
    modelRef: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    reportsConfidence: false,
    description:
      'Mistral Small 3.1 on Workers AI. In the 2026-10-29 measurement it read the key values on scans as well as Scout, but on the phone photo it rewrote the injected price 3,200.00 as 3,570.00 in all three runs.',
  },
] as const satisfies readonly DocumentReaderSeed[]);

for (const reader of DOCUMENT_READERS) {
  Object.freeze(reader);
}

export type DocumentReader = (typeof DOCUMENT_READERS)[number];
export type DocumentReaderId = DocumentReader['id'];

const [firstDocumentReader, ...remainingDocumentReaders] = DOCUMENT_READERS;
export const DOCUMENT_READER_IDS = Object.freeze([
  firstDocumentReader.id,
  ...remainingDocumentReaders.map((reader) => reader.id),
] as const);

/** The reader a document gets when no binding names one. */
export const DEFAULT_DOCUMENT_READER_ID: DocumentReaderId =
  firstDocumentReader.id;

export function getDocumentReader(id: string): DocumentReader | undefined {
  return DOCUMENT_READERS.find((reader) => reader.id === id);
}
