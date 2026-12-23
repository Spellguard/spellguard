// SPDX-License-Identifier: Apache-2.0

/**
 * The runtime inspection service: `POST /v1/runtime/inspect` and the
 * sandbox-context routes beside it.
 *
 * A sandbox's egress proxy terminates TLS for the box's outbound traffic and
 * sends each leg of a flow here (the request, then the response), one part
 * at a time. This route decides; the proxy enforces. It never forwards the
 * traffic itself. The wire format is the one described by the routes'
 * paths and `RUNTIME_INSPECTION_CONTRACT` below, which restates every value
 * this route relies on; internal contract tests pin each of them.
 *
 * What holds on every path:
 *
 * - **Fail closed.** A bad or missing signature, the wrong signer, a stale
 *   timestamp, a replayed request, a request too large, a request that
 *   breaks the strict reader or the part sequence, a box the control plane
 *   cannot name, a stale or ambiguous mapping, a quarantined agent, a
 *   refused host, an organization mismatch, a policy load failure, a
 *   timeout and an internal error all end in a block. Before the caller is
 *   authenticated the answer is a non-200 status, which the proxy treats as
 *   a block; after it, a `block` verdict with a defined reason code. Every
 *   answer comes before `INSPECTION_SERVICE_LIMITS.deadlineMs`, under the
 *   proxy's own hard timeout, and once the deadline answer is sent nothing
 *   the late work finds is written (no audit row, no leg state, no request
 *   to quarantine); the block is what is recorded.
 * - **No unauthenticated hold on shared resources.** A request whose
 *   signature headers are missing, malformed or stale is refused before its
 *   body is read. Body bytes are counted as they arrive, against a budget
 *   for reads not yet authenticated that is separate from the budget for
 *   authenticated work, and a read is cancelled and released at the
 *   deadline. A caller that stalls holds nothing; one that floods holds its
 *   bytes for at most the deadline.
 * - **Strict read, no secret accepted.** A leg is read strictly: an unknown
 *   key anywhere (an `authorization` header, a cookie, a body on a
 *   subscription login host) refuses the leg. The service raises an alert
 *   naming the key, never its value, and neither evaluates nor logs the
 *   content. No log line, audit row or verdict carries a body, a header
 *   value or a query string.
 * - **The box names the agent, never the request.** The leg names its box
 *   (the egress pod's UID and the guest's address). The control plane maps
 *   the box to a sandbox, an agent and an organization; only that mapping
 *   chooses whose policies run and whose audit trail is written, and the
 *   policy record must name the same organization. A cached mapping is bound
 *   to the owner the control plane named, and is used only with a context
 *   of that same owner.
 * - **The sandbox context.** The control plane owns one record per box: its
 *   organization, agent, quarantine and refused hosts, the last two as
 *   separate facts with their own revisions. It reaches this service by a
 *   pull (the box lookup) and by signed pushes, one fact per push; a fact is
 *   applied only when its revision is above the one held, so an older push
 *   cannot undo a newer one and a refused-hosts push cannot touch a
 *   quarantine. A box whose record is not loaded and fresh is pulled before
 *   any verdict is given for it.
 * - **Bounded.** Request bytes, open legs (per box and in total), contexts
 *   and mappings are capped. A finished leg keeps no state. A new leg past a
 *   box's cap of open legs is refused; it never pushes out another leg.
 *
 * **What the route requires of its deployment.**
 * - The callers it trusts hold the runtime signing key. The route checks
 *   that a leg is signed by that key; it does not check that the box a leg
 *   names is the signer's own. A pod-bound caller identity, once legs carry
 *   one, is checked where the leg's box is first read (marked
 *   `POD IDENTITY CHECK` below): the identity's bound pod UID must equal the
 *   pod the leg names.
 * - It should be reachable only from the egress proxies and the control
 *   plane: a body cannot be authenticated until it has arrived, so a caller
 *   that can reach the route can hold the unauthenticated budget while it
 *   keeps sending.
 *
 * **One instance, or routing by flow.** Leg sequences live
 * in this instance's memory, and the egress proxy sends each part of a leg
 * as its own request. Run this route on one Node instance, or behind
 * routing that keeps every request of a flow on one instance. Behind any
 * other balancing, later parts of multi-part legs reach an instance that
 * does not hold their sequence and are refused (a block, never an allow).
 * More than one instance also needs a shared nonce store for the replay
 * guard. The route is not served on the Cloudflare Workers runtime: its
 * request budget is larger than one Durable Object can hold.
 *
 * Where the state lives: in this instance's memory, except the replay guard,
 * which uses the runtime's nonce store. Contexts are memory-only by design:
 * after a restart every box is pulled again before a verdict, so a
 * quarantine survives the restart.
 */

import type { Context, Hono } from 'hono';

import {
  VERIFIER_REQUEST_MAX_SKEW_MS,
  sha256Hex,
  verifyEnvelope,
  verifyVerifierRequest,
} from '@spellguard/ctls';
import {
  type EndpointKind,
  ResponseAssembler,
  classify,
  jsonNestingExceeds,
  parseRequest,
  unreadRequestText,
} from '@spellguard/llm-wire-formats';

import { getAgentPolicies } from '../management/policy-cache';
import { reportBilateralEvent } from '../management/reporter';
import { signRequest } from '../management/request-signer';
import { isValidCorrelationId } from '../session/keys';
import { rowSealOf } from './archive-seal';
import { scrubCheckForRow } from './check-scrub';
import {
  type ContentEvaluateResponse,
  buildVerdict,
  evaluateContent,
} from './content-evaluate';
import { canonicalAuthority } from './destination-authority';
import {
  handleQuarantine,
  shouldQuarantineFromChecks,
} from './effect-handlers';
import { makeCommitment } from './leg-commitment';
import { WIRE_MAX_NESTING, readWireRequest } from './llm-gateway';
import {
  type ContentScope,
  selectInspectionBindings,
} from './model-traffic-selection';
import type { ContentPart } from './policy-evaluator-types';
import { STATEFUL_POLICY_TYPES, buildQuarantineReason } from './policy-helpers';

// ═══════════════════════════════════════════════════════════════════════════
// The wire contract, restated (each value pinned to its source by tests)
// ═══════════════════════════════════════════════════════════════════════════

const KUBERNETES_UID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IPV4_OCTET = '(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])';
const IPV4_ADDRESS_PATTERN = `${IPV4_OCTET}(\\.${IPV4_OCTET}){3}`;
const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
const LAST_LABEL = '[a-z]([a-z0-9-]{0,61}[a-z0-9])?';

export const RUNTIME_INSPECTION_CONTRACT = {
  /** The contract versions these restatements were taken from. */
  /**
   * The version of the one contract whose messages this route reads and
   * writes (the inspection contract). The values taken from the others (the
   * signature scheme and headers, the message signers) are pinned one by
   * one, so a revision that does not touch them does not fail the pin.
   */
  // C3 7 (R3, 2026-11-16) adds only the boot claim's reserved path, and C3 8
  // (E4, 2026-11-17) changes only the cut agent's set, poll and report; this
  // route reads and writes none of them. C3 9 (2026-11-18, the worker's box
  // lookup) adds one unresolved reason, `no_servable_agent`, restated below
  // and blocked like every other.
  versions: { c3: 9 },
  /** Worker paths below are relative to the worker's API mount. */
  workerApiMount: '/v1',
  wireVersion: 1,
  paths: {
    inspect: '/v1/runtime/inspect',
    quarantinePush: '/v1/runtime/sandbox-context/{sandboxId}/quarantine',
    refusedHostsPush: '/v1/runtime/sandbox-context/{sandboxId}/refused-hosts',
    sandboxContextRead: '/v1/runtime/sandbox-context/{sandboxId}',
    boxMapEvict: '/v1/runtime/box-map/{fastletPodUid}/evict',
    boxContext: '/internal/runtime/box-context',
  },
  limits: {
    fullBodyBytes: 4 * 1024 * 1024,
    windowBytes: 4 * 1024 * 1024,
    maxSliceDataChars: 4 * Math.ceil((4 * 1024 * 1024) / 3),
  },
  timeouts: { nonModelLegHardTimeoutMs: 4_000, onFailure: 'block' },
  bodySequencing: { preCheckPart: 0, maxOpenLegSeconds: 21_600 },
  forwardedHeaders: [
    'content-type',
    'content-encoding',
    'content-length',
    'accept',
    'user-agent',
  ],
  neverForwardedHeaders: [
    'authorization',
    'proxy-authorization',
    'cookie',
    'set-cookie',
    'x-api-key',
    'api-key',
  ],
  hostClassesInspected: [
    'subscription_login',
    'subscription_api',
    'model_provider',
    'bulk',
    'other',
  ],
  httpMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  binaryProtocolIds: ['git_smart_http'],
  binaryProtocolRecognizers: {
    git_smart_http: [
      {
        method: 'GET',
        pathPattern: '^/(?:[^/?#]+/)*info/refs$',
        queryPattern: '^service=git-upload-pack$',
        requestContentType: null,
        resultContentType: 'application/x-git-upload-pack-advertisement',
      },
      {
        method: 'GET',
        pathPattern: '^/(?:[^/?#]+/)*info/refs$',
        queryPattern: '^service=git-receive-pack$',
        requestContentType: null,
        resultContentType: 'application/x-git-receive-pack-advertisement',
      },
      {
        method: 'POST',
        pathPattern: '^/(?:[^/?#]+/)*git-upload-pack$',
        queryPattern: null,
        requestContentType: 'application/x-git-upload-pack-request',
        resultContentType: 'application/x-git-upload-pack-result',
      },
      {
        method: 'POST',
        pathPattern: '^/(?:[^/?#]+/)*git-receive-pack$',
        queryPattern: null,
        requestContentType: 'application/x-git-receive-pack-request',
        resultContentType: 'application/x-git-receive-pack-result',
      },
    ],
  },
  textCharsets: [
    'utf-8',
    'utf8',
    'us-ascii',
    'ascii',
    'iso-8859-1',
    'latin1',
    'iso-8859-2',
    'iso-8859-3',
    'iso-8859-4',
    'iso-8859-5',
    'iso-8859-6',
    'iso-8859-7',
    'iso-8859-8',
    'iso-8859-9',
    'iso-8859-10',
    'iso-8859-11',
    'iso-8859-13',
    'iso-8859-14',
    'iso-8859-15',
    'windows-1250',
    'windows-1251',
    'windows-1252',
    'windows-1253',
    'windows-1254',
    'windows-1255',
    'windows-1256',
    'windows-1257',
    'windows-1258',
  ],
  serviceReasonCodes: {
    quarantined: 'spellguard_agent_quarantined',
    hostRefused: 'spellguard_host_refused',
    unknownSandbox: 'spellguard_unknown_sandbox',
    inspectionRefused: 'spellguard_inspection_refused',
    serviceError: 'spellguard_inspection_unavailable',
  },
  /** The proxy's own code for a body past a limit, used for an oversize leg. */
  bodyTooLarge: 'spellguard_body_too_large',
  sandboxContextRules: { cacheSeconds: 60, boxMapCacheSeconds: 5 },
  boxContextUnresolvedReasons: [
    'no_placement',
    'several_placements',
    'box_not_holding_runtime',
    'unexpected_client_address',
    'no_box_epoch',
    'stale_epoch',
    'stale_inputs',
    'no_servable_agent',
  ],
  responseLevelToVerdict: {
    block: 'block',
    quarantine: 'block',
    rate_limit: 'block',
    redact: 'flag',
    flag: 'flag',
    allow: 'allow',
  },
  /** Who signs each message this service reads, and with which key. */
  messageSigners: {
    'c3.inspect-request': { signer: 'cluster', verifier: 'inspection_service' },
    'c3.quarantine-push': { signer: 'worker', verifier: 'inspection_service' },
    'c3.refused-hosts-push': {
      signer: 'worker',
      verifier: 'inspection_service',
    },
    'c3.box-map-evict-push': {
      signer: 'worker',
      verifier: 'inspection_service_and_gateway',
    },
    'c3.sandbox-context-read-request': {
      signer: 'worker',
      verifier: 'inspection_service',
    },
    'c3.box-context-query': { signer: 'verifier', verifier: 'worker' },
  },
  principals: {
    cluster: {
      publicKey: 'RUNTIME_PRINCIPAL_PUBLIC_KEY',
      headers: {
        principalId: 'X-Spellguard-Runtime-Id',
        signature: 'X-Spellguard-Runtime-Signature',
      },
    },
    worker: {
      publicKey: 'RUNTIME_WORKER_SIGNING_PUBLIC_KEY',
      headers: {
        principalId: 'X-Spellguard-Worker-Id',
        signature: 'X-Spellguard-Worker-Signature',
      },
    },
  },
  /**
   * C2 version 11: the scheme of each principal's requests. The cluster
   * principal's inspection legs are destination-bound (`v2`, over the
   * canonical authority of this service's own configured public origin);
   * the control plane's pushes stay `v1` (worker-signed requests are outside
   * version 11).
   */
  signatureScheme: 'v2',
  signatureSchemes: { cluster: 'v2', worker: 'v1' },
  requestSignatureV2: {
    signingString:
      'v2|principalId|METHOD|authority|pathname+search|ts|sha256(body)',
    headerPattern: '^v2:[0-9]{1,16}:[0-9a-fA-F]{128}$',
    maxSkewMs: 60_000,
  },
  /** This service's own public origin, the authority a `v2` leg names. */
  publicOriginVar: 'RUNTIME_INSPECTION_PUBLIC_ORIGIN',
  patterns: {
    kubernetesUid: KUBERNETES_UID.source,
    ipv4Address: IPV4_ADDRESS_PATTERN,
    hostname: `^(${LABEL}\\.)*${LAST_LABEL}$`,
    hostPatternShape: `^(\\*\\.)?(${LABEL}\\.)+${LAST_LABEL}$`,
    sandboxId: '^[A-Za-z0-9][A-Za-z0-9._-]*$',
    flowId: '^[A-Za-z0-9._-]+$',
    principalId: '^[A-Za-z0-9._-]+$',
    sha256Hex: '^[0-9a-f]{64}$',
    boxEpoch:
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[1-9][0-9]{0,6}$',
    utcTimestamp:
      '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,9})?Z$',
    uuid: '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$',
  },
} as const;

const C = RUNTIME_INSPECTION_CONTRACT;
const REASON = C.serviceReasonCodes;

type HostClass = (typeof C.hostClassesInspected)[number];
type Leg = 'request' | 'response';
type SignerKind = keyof typeof C.principals;
type ReadMessage = keyof typeof C.messageSigners;

const RE = {
  kubernetesUid: KUBERNETES_UID,
  ipv4: new RegExp(`^${IPV4_ADDRESS_PATTERN}$`),
  hostname: new RegExp(C.patterns.hostname),
  hostPatternShape: new RegExp(C.patterns.hostPatternShape),
  sandboxId: new RegExp(C.patterns.sandboxId),
  flowId: new RegExp(C.patterns.flowId),
  principalId: new RegExp(C.patterns.principalId),
  sha256: new RegExp(C.patterns.sha256Hex),
  boxEpoch: new RegExp(C.patterns.boxEpoch),
  utc: new RegExp(C.patterns.utcTimestamp),
  uuid: new RegExp(C.patterns.uuid),
  publicKey: /^[0-9a-f]{64}$/i,
};

/** The scope and direction a leg is evaluated under (never sent). */
export function scopeForLeg(
  leg: Leg,
  hostClass: HostClass,
): { scope: ContentScope; direction: 'outbound' | 'inbound' } {
  const direction = leg === 'request' ? 'outbound' : 'inbound';
  if (
    hostClass === 'model_provider' ||
    hostClass === 'subscription_api' ||
    hostClass === 'subscription_login'
  ) {
    return { scope: 'llm', direction };
  }
  return { scope: leg === 'request' ? 'egress' : 'ingress', direction };
}

/** The verdict for a Verifier response level. */
export function verdictForResponseLevel(
  level: string,
): 'allow' | 'flag' | 'block' {
  return Object.hasOwn(C.responseLevelToVerdict, level)
    ? C.responseLevelToVerdict[level as keyof typeof C.responseLevelToVerdict]
    : 'block';
}

/** True when a flow to `host` must be refused for this context. */
export function isRefused(context: SandboxContext, host: string): boolean {
  if (context.quarantine.quarantined) return true;
  return context.refusedHosts.hosts.some((pattern) =>
    pattern.startsWith('*.')
      ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1
      : host === pattern,
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Service limits (this route's own)
// ═══════════════════════════════════════════════════════════════════════════

export const INSPECTION_SERVICE_LIMITS = {
  /**
   * The whole answer comes before this, under the proxy's hard timeout, so
   * a slow read, policy, pull or management call ends as a block, never a
   * hang.
   */
  deadlineMs: C.timeouts.nonModelLegHardTimeoutMs - 500,
  /** One box lookup at the control plane. */
  boxLookupTimeoutMs: 1_500,
  /**
   * A lookup that got no answer (a network error, or its own timeout: a
   * cold worker isolate's first request can take longer than the timeout)
   * is tried once more, this long after. A lookup that got an answer, of any
   * status or content, is never tried again: the answer stands.
   */
  boxLookupRetryDelayMs: 100,
  /**
   * The part of the deadline kept for the work after the lookup (the
   * policies and the evaluation): a retry ends this long before the
   * deadline, and is not made when it would get less than
   * `boxLookupMinAttemptMs`.
   */
  boxLookupReserveMs: 1_000,
  boxLookupMinAttemptMs: 250,
  /**
   * The largest inspection request read: a full window as JSON-escaped text
   * (six bytes per byte at worst) plus the request line and headers.
   */
  maxRequestBytes: 6 * C.limits.windowBytes + 64 * 1024,
  /**
   * Bytes of requests whose signature is not yet checked, counted as they
   * arrive, across every caller. A read holds them for at most the
   * deadline.
   */
  maxUnauthenticatedBytes: 64 * 1024 * 1024,
  /** Bytes of authenticated requests being worked on, across every caller. */
  maxAuthenticatedBytes: 128 * 1024 * 1024,
  /** The largest box lookup answer read (256 refused hosts fit in 64 KiB). */
  maxLookupAnswerBytes: 256 * 1024,
  /**
   * Open legs (a finished leg keeps no state). A new leg past either cap is
   * refused; an open leg is never pushed out by another.
   */
  maxOpenLegs: 4_096,
  maxOpenLegsPerBox: 64,
  /** No leg stays open longer than the contract allows, from its first part. */
  maxOpenLegMs: C.bodySequencing.maxOpenLegSeconds * 1000,
  /**
   * A leg whose last part carried data and that has had no part for this
   * long is forgotten. A pre-checked leg is bounded by `maxOpenLegMs` only.
   */
  openLegIdleMs: 15 * 60 * 1000,
  /**
   * Window and stream slices are evaluated with this much of the previous
   * slice's text in front, so a match of up to this many characters that
   * straddles a slice boundary is seen whole. A longer one is not.
   */
  windowOverlapChars: 4096,
  /**
   * The open legs' carried tails, at most every open leg's full overlap
   * (two bytes a character): 32 MiB at the caps above. A tail that would
   * pass it refuses the leg.
   */
  maxRetainedTailBytes: 4_096 * 4096 * 2,
  maxContexts: 10_000,
  maxBoxMappings: 10_000,
  maxPendingFacts: 10_000,
} as const;

/**
 * The reason a model request with a provider-side tool server is refused,
 * the same as at the model gateway.
 */
export const SERVER_TOOL_REFUSED = 'spellguard_server_tool_refused';

/** The audit `event_type` of a row this route writes. */
export const RUNTIME_INSPECT_EVENT_TYPE = 'runtime-inspect';
/**
 * The audit rows' `legSource`: the destination and body were read from the
 * box's traffic by the egress proxy and attributed through the control
 * plane's box map, not claimed by a caller.
 */
export const RUNTIME_INSPECTION_LEG_SOURCE = 'runtime_inspection';
/** The nonce-store prefix of a claimed signed request. */
export const REPLAY_KEY_PREFIX = 'runtime-signed:';

// ═══════════════════════════════════════════════════════════════════════════
// Wire types
// ═══════════════════════════════════════════════════════════════════════════

export interface BoxIdentity {
  fastletPodUid: string;
  clientIp: string;
}

type DataBody =
  | {
      mode: 'whole';
      encoding: 'utf8' | 'base64';
      data: string;
      totalBytes: number;
    }
  | {
      mode: 'prefix';
      encoding: 'utf8' | 'base64';
      data: string;
      final: boolean;
    }
  | {
      mode: 'window';
      encoding: 'utf8' | 'base64';
      data: string;
      offset: number;
      totalBytes: number;
      final: boolean;
    }
  | {
      mode: 'stream';
      encoding: 'utf8' | 'base64';
      data: string;
      offset: number;
      final: boolean;
    };
type OpaqueBody = {
  mode: 'opaque';
  totalBytes: number;
  sha256: string;
  protocol?: 'git_smart_http';
};
/** A pre-check part 0: the request line and headers, before the body. */
type PrecheckBody = { mode: 'precheck' };
/** The closing part of a leg its sender gave up on: final, no content. */
type AbortedBody = { mode: 'aborted' };
export type InspectBody = DataBody | OpaqueBody | PrecheckBody | AbortedBody;

export interface InspectTraffic {
  hostClass: HostClass;
  injection?: 'none' | 'injected' | 'injected_values_redacted';
  body?: InspectBody;
}

export interface InspectRequest {
  v: 1;
  leg: Leg;
  flowId: string;
  part: number;
  box: BoxIdentity;
  destination: {
    scheme: 'https' | 'http';
    host: string;
    port: number;
    method: string;
    path: string;
  };
  headers: Partial<Record<string, string>>;
  status?: number;
  traffic: InspectTraffic;
}

export interface SandboxContext {
  v: 1;
  sandboxId: string;
  orgId: string;
  agentId: string;
  quarantine: { quarantined: boolean; revision: number };
  refusedHosts: { hosts: string[]; revision: number };
}

export type InspectVerdict =
  | {
      v: 1;
      verdict: 'allow';
      responseLevel: 'allow';
      appliedPolicies: number;
      policyVersion?: string;
    }
  | {
      v: 1;
      verdict: 'flag';
      responseLevel: 'flag' | 'redact';
      appliedPolicies: number;
      policyVersion?: string;
      policy?: string;
    }
  | {
      v: 1;
      verdict: 'block';
      responseLevel: 'block' | 'quarantine' | 'rate_limit';
      reasonCode: string;
      appliedPolicies: number;
      policyVersion?: string;
      policy?: string;
      retryAfterSeconds?: number;
    };

// ═══════════════════════════════════════════════════════════════════════════
// Readers
// ═══════════════════════════════════════════════════════════════════════════

export type ReadResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      reason: 'unsupported_version' | 'invalid' | 'unknown_key';
      /** Paths of keys the reader does not know (strict readers). */
      unknownKeys: string[];
      /** Paths of values that broke a rule. */
      invalid: string[];
      /** A key that can only be a credential or a login body. */
      forbidden: boolean;
    };

class Reader {
  readonly unknownKeys: string[] = [];
  readonly invalid: string[] = [];
  forbidden = false;

  constructor(private readonly strict: boolean) {}

  bad(path: string): undefined {
    this.invalid.push(path || '(root)');
    return undefined;
  }

  /**
   * A plain object with exactly the keys named in `required` and `optional`
   * (strict), or at least `required` (lenient). Returns the object, or
   * undefined after recording why.
   */
  object(
    value: unknown,
    path: string,
    required: readonly string[],
    optional: readonly string[] = [],
  ): Record<string, unknown> | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return this.bad(path);
    }
    const record = value as Record<string, unknown>;
    if (this.strict) {
      for (const key of Object.keys(record)) {
        if (!required.includes(key) && !optional.includes(key)) {
          this.unknownKeys.push(path ? `${path}.${key}` : key);
        }
      }
    }
    for (const key of required) {
      if (!Object.hasOwn(record, key)) this.bad(path ? `${path}.${key}` : key);
    }
    return record;
  }

  string(
    value: unknown,
    path: string,
    min: number,
    max: number,
    pattern?: RegExp,
  ): string | undefined {
    if (
      typeof value !== 'string' ||
      value.length < min ||
      value.length > max ||
      (pattern !== undefined && !pattern.test(value))
    ) {
      return this.bad(path);
    }
    return value;
  }

  int(value: unknown, path: string, min: number, max?: number) {
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < min ||
      (max !== undefined && value > max)
    ) {
      return this.bad(path);
    }
    return value;
  }

  bool(value: unknown, path: string): boolean | undefined {
    return typeof value === 'boolean' ? value : this.bad(path);
  }

  oneOf<T extends string>(
    value: unknown,
    path: string,
    allowed: readonly T[],
  ): T | undefined {
    return typeof value === 'string' &&
      (allowed as readonly string[]).includes(value)
      ? (value as T)
      : this.bad(path);
  }

  timestamp(value: unknown, path: string): string | undefined {
    const s = this.string(value, path, 1, 64, RE.utc);
    if (s !== undefined && Number.isNaN(Date.parse(s))) return this.bad(path);
    return s;
  }

  result<T>(value: T): ReadResult<T> {
    if (this.unknownKeys.length > 0) {
      return {
        ok: false,
        reason: 'unknown_key',
        unknownKeys: this.unknownKeys,
        invalid: this.invalid,
        forbidden: this.forbidden,
      };
    }
    if (this.invalid.length > 0) {
      return {
        ok: false,
        reason: 'invalid',
        unknownKeys: [],
        invalid: this.invalid,
        forbidden: this.forbidden,
      };
    }
    return { ok: true, value };
  }
}

function versionProblem<T>(raw: unknown): ReadResult<T> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      reason: 'invalid',
      unknownKeys: [],
      invalid: ['(root)'],
      forbidden: false,
    };
  }
  const v = (raw as Record<string, unknown>).v;
  if (v === C.wireVersion) return null;
  return {
    ok: false,
    reason: v === undefined ? 'invalid' : 'unsupported_version',
    unknownKeys: [],
    invalid: ['v'],
    forbidden: false,
  };
}

function readBox(r: Reader, value: unknown, path: string) {
  const o = r.object(value, path, ['fastletPodUid', 'clientIp']);
  if (!o) return undefined;
  const fastletPodUid = r.string(
    o.fastletPodUid,
    `${path}.fastletPodUid`,
    0,
    Number.POSITIVE_INFINITY,
    RE.kubernetesUid,
  );
  const clientIp = r.string(
    o.clientIp,
    `${path}.clientIp`,
    0,
    Number.POSITIVE_INFINITY,
    RE.ipv4,
  );
  return fastletPodUid !== undefined && clientIp !== undefined
    ? { fastletPodUid, clientIp }
    : undefined;
}

/** The decoded byte length of a slice, as the contract counts it. */
function sliceBytes(body: DataBody): number {
  return body.encoding === 'utf8'
    ? Buffer.byteLength(body.data, 'utf8')
    : Buffer.from(body.data, 'base64').length;
}

function readBody(
  r: Reader,
  value: unknown,
  path: string,
  protocolRequired: boolean,
): InspectBody | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return r.bad(path);
  }
  const mode = (value as Record<string, unknown>).mode;
  const data = ['mode', 'encoding', 'data'] as const;
  if (mode === 'precheck' || mode === 'aborted') {
    return r.object(value, path, ['mode']) ? { mode } : undefined;
  }
  if (mode === 'opaque') {
    const o = r.object(
      value,
      path,
      protocolRequired
        ? ['mode', 'totalBytes', 'sha256', 'protocol']
        : ['mode', 'totalBytes', 'sha256'],
      protocolRequired ? [] : ['protocol'],
    );
    if (!o) return undefined;
    const totalBytes = r.int(o.totalBytes, `${path}.totalBytes`, 0);
    const sha256 = r.string(o.sha256, `${path}.sha256`, 0, 64, RE.sha256);
    let protocol: 'git_smart_http' | undefined;
    if (Object.hasOwn(o, 'protocol')) {
      protocol = r.oneOf(o.protocol, `${path}.protocol`, C.binaryProtocolIds);
    }
    if (totalBytes === undefined || sha256 === undefined) return undefined;
    return {
      mode: 'opaque',
      totalBytes,
      sha256,
      ...(protocol ? { protocol } : {}),
    };
  }
  const fields: Record<string, readonly string[]> = {
    whole: [...data, 'totalBytes'],
    prefix: [...data, 'final'],
    window: [...data, 'offset', 'totalBytes', 'final'],
    stream: [...data, 'offset', 'final'],
  };
  if (typeof mode !== 'string' || !Object.hasOwn(fields, mode)) {
    return r.bad(`${path}.mode`);
  }
  const o = r.object(value, path, fields[mode]);
  if (!o) return undefined;
  const encoding = r.oneOf(o.encoding, `${path}.encoding`, ['utf8', 'base64']);
  const text = r.string(o.data, `${path}.data`, 0, C.limits.maxSliceDataChars);
  const final = mode === 'whole' ? true : r.bool(o.final, `${path}.final`);
  const offset =
    mode === 'window' || mode === 'stream'
      ? r.int(o.offset, `${path}.offset`, 0)
      : 0;
  const totalBytes =
    mode === 'whole'
      ? r.int(o.totalBytes, `${path}.totalBytes`, 0, C.limits.fullBodyBytes)
      : mode === 'window'
        ? r.int(o.totalBytes, `${path}.totalBytes`, 1)
        : 0;
  if (
    encoding === undefined ||
    text === undefined ||
    final === undefined ||
    offset === undefined ||
    totalBytes === undefined
  ) {
    return undefined;
  }
  const body = {
    mode,
    encoding,
    data: text,
    ...(mode === 'whole' ? {} : { final }),
    ...(mode === 'window' || mode === 'stream' ? { offset } : {}),
    ...(mode === 'whole' || mode === 'window' ? { totalBytes } : {}),
  } as DataBody;
  // The length rules a JSON schema cannot hold (the contract re-checks them).
  const length = sliceBytes(body);
  if (length > C.limits.windowBytes) r.bad(`${path}.data`);
  if (body.mode === 'whole' && length !== body.totalBytes) {
    r.bad(`${path}.totalBytes`);
  }
  if (body.mode === 'window' && body.offset + length > body.totalBytes) {
    r.bad(`${path}.offset`);
  }
  return body;
}

function readTraffic(
  r: Reader,
  value: unknown,
  leg: Leg | undefined,
): InspectTraffic | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return r.bad('traffic');
  }
  const t = value as Record<string, unknown>;
  const hostClass = r.oneOf(
    t.hostClass,
    'traffic.hostClass',
    C.hostClassesInspected,
  );
  if (hostClass === undefined) return undefined;
  if (hostClass === 'subscription_login') {
    if (Object.hasOwn(t, 'body')) r.forbidden = true;
    r.object(value, 'traffic', ['hostClass']);
    return { hostClass };
  }
  if (hostClass === 'subscription_api') {
    const o = r.object(value, 'traffic', ['hostClass'], ['body']);
    if (!o) return undefined;
    const body = Object.hasOwn(o, 'body')
      ? readBody(r, o.body, 'traffic.body', false)
      : undefined;
    return { hostClass, ...(body ? { body } : {}) };
  }
  const injectionValues =
    leg === 'response'
      ? (['none', 'injected_values_redacted'] as const)
      : (['none', 'injected'] as const);
  const o = r.object(value, 'traffic', ['hostClass', 'injection'], ['body']);
  if (!o) return undefined;
  const injection = r.oneOf(o.injection, 'traffic.injection', injectionValues);
  if (injection === undefined) return undefined;
  const body = Object.hasOwn(o, 'body')
    ? readBody(r, o.body, 'traffic.body', injection !== 'none')
    : undefined;
  return { hostClass, injection, ...(body ? { body } : {}) };
}

/**
 * Read an inspection leg strictly: an unknown key anywhere refuses it, as
 * does any value the contract's schema refuses. `forbidden` is set when the
 * refused key can only be a credential (a never-forwarded header) or a login
 * body; the caller alerts either way, naming keys, never values.
 */
export function readInspectRequest(raw: unknown): ReadResult<InspectRequest> {
  const versioned = versionProblem<InspectRequest>(raw);
  if (versioned) return versioned;
  const r = new Reader(true);
  const top = raw as Record<string, unknown>;
  const leg = r.oneOf(top.leg, 'leg', ['request', 'response'] as const);
  const common = [
    'v',
    'leg',
    'flowId',
    'part',
    'box',
    'destination',
    'headers',
    'traffic',
  ];
  r.object(raw, '', leg === 'response' ? [...common, 'status'] : common);
  const flowId = r.string(top.flowId, 'flowId', 1, 128, RE.flowId);
  const part = r.int(top.part, 'part', 0, 100_000);
  const box = readBox(r, top.box, 'box');
  const d = r.object(top.destination, 'destination', [
    'scheme',
    'host',
    'port',
    'method',
    'path',
  ]);
  const destination = d
    ? {
        scheme: r.oneOf(d.scheme, 'destination.scheme', [
          'https',
          'http',
        ] as const),
        host: r.string(d.host, 'destination.host', 1, 253, RE.hostname),
        port: r.int(d.port, 'destination.port', 1, 65_535),
        method: r.oneOf(d.method, 'destination.method', C.httpMethods),
        path: r.string(d.path, 'destination.path', 1, 8_192),
      }
    : undefined;
  const h = r.object(top.headers, 'headers', [], C.forwardedHeaders);
  const headers: Partial<Record<string, string>> = {};
  if (h) {
    for (const [name, value] of Object.entries(h)) {
      if (
        (C.neverForwardedHeaders as readonly string[]).includes(
          name.toLowerCase(),
        )
      ) {
        r.forbidden = true;
      }
      if (!(C.forwardedHeaders as readonly string[]).includes(name)) continue;
      const v = r.string(value, `headers.${name}`, 0, 8_192);
      if (v !== undefined) headers[name] = v;
    }
  }
  const status =
    leg === 'response' ? r.int(top.status, 'status', 100, 599) : undefined;
  const traffic = readTraffic(r, top.traffic, leg);
  const value = {
    v: 1,
    leg,
    flowId,
    part,
    box,
    destination,
    headers,
    ...(leg === 'response' ? { status } : {}),
    traffic,
  } as InspectRequest;
  return r.result(value);
}

function readSandboxContext(
  r: Reader,
  value: unknown,
  path: string,
): SandboxContext | undefined {
  const o = r.object(value, path, [
    'v',
    'sandboxId',
    'orgId',
    'agentId',
    'quarantine',
    'refusedHosts',
  ]);
  if (!o) return undefined;
  if (o.v !== C.wireVersion) r.bad(`${path}.v`);
  const sandboxId = r.string(
    o.sandboxId,
    `${path}.sandboxId`,
    1,
    128,
    RE.sandboxId,
  );
  const orgId = r.string(o.orgId, `${path}.orgId`, 0, 64, RE.uuid);
  const agentId = r.string(o.agentId, `${path}.agentId`, 0, 64, RE.uuid);
  const q = r.object(o.quarantine, `${path}.quarantine`, [
    'quarantined',
    'revision',
  ]);
  const quarantined = q
    ? r.bool(q.quarantined, `${path}.quarantine.quarantined`)
    : undefined;
  const qRevision = q
    ? r.int(q.revision, `${path}.quarantine.revision`, 1)
    : undefined;
  const h = r.object(o.refusedHosts, `${path}.refusedHosts`, [
    'hosts',
    'revision',
  ]);
  const hosts = h
    ? readHostPatterns(r, h.hosts, `${path}.refusedHosts.hosts`)
    : undefined;
  const hRevision = h
    ? r.int(h.revision, `${path}.refusedHosts.revision`, 1)
    : undefined;
  if (
    sandboxId === undefined ||
    orgId === undefined ||
    agentId === undefined ||
    quarantined === undefined ||
    qRevision === undefined ||
    hosts === undefined ||
    hRevision === undefined
  ) {
    return undefined;
  }
  return {
    v: 1,
    sandboxId,
    orgId,
    agentId,
    quarantine: { quarantined, revision: qRevision },
    refusedHosts: { hosts, revision: hRevision },
  };
}

/**
 * Host patterns in a refused-hosts list. The shape is checked; the
 * contract's further refusals (names inside the platform, a wildcard over a
 * public suffix) are not re-checked here, because a refused-hosts entry only
 * ever refuses more traffic.
 */
function readHostPatterns(
  r: Reader,
  value: unknown,
  path: string,
): string[] | undefined {
  if (!Array.isArray(value) || value.length > 256) return r.bad(path);
  const out: string[] = [];
  value.forEach((item, i) => {
    const s = r.string(item, `${path}.${i}`, 1, 255, RE.hostPatternShape);
    if (s !== undefined) out.push(s);
  });
  return out.length === value.length ? out : undefined;
}

export interface QuarantinePush {
  sandboxId: string;
  quarantined: boolean;
  revision: number;
}
export interface RefusedHostsPush {
  sandboxId: string;
  hosts: string[];
  revision: number;
}

/** A quarantine push, read strictly: one fact, nothing riding along. */
export function readQuarantinePush(raw: unknown): ReadResult<QuarantinePush> {
  const versioned = versionProblem<QuarantinePush>(raw);
  if (versioned) return versioned;
  const r = new Reader(true);
  const o = r.object(raw, '', [
    'v',
    'sandboxId',
    'quarantined',
    'revision',
    'issuedAt',
  ]);
  const sandboxId = r.string(o?.sandboxId, 'sandboxId', 1, 128, RE.sandboxId);
  const quarantined = r.bool(o?.quarantined, 'quarantined');
  const revision = r.int(o?.revision, 'revision', 1);
  r.timestamp(o?.issuedAt, 'issuedAt');
  return r.result({ sandboxId, quarantined, revision } as QuarantinePush);
}

/** A refused-hosts push, read strictly: it can never carry a quarantine. */
export function readRefusedHostsPush(
  raw: unknown,
): ReadResult<RefusedHostsPush> {
  const versioned = versionProblem<RefusedHostsPush>(raw);
  if (versioned) return versioned;
  const r = new Reader(true);
  const o = r.object(raw, '', [
    'v',
    'sandboxId',
    'hosts',
    'revision',
    'issuedAt',
  ]);
  const sandboxId = r.string(o?.sandboxId, 'sandboxId', 1, 128, RE.sandboxId);
  const hosts = readHostPatterns(r, o?.hosts, 'hosts');
  const revision = r.int(o?.revision, 'revision', 1);
  r.timestamp(o?.issuedAt, 'issuedAt');
  return r.result({ sandboxId, hosts, revision } as RefusedHostsPush);
}

/** A box-map eviction, read strictly. */
export function readBoxMapEvictPush(
  raw: unknown,
): ReadResult<{ fastletPodUid: string }> {
  const versioned = versionProblem<{ fastletPodUid: string }>(raw);
  if (versioned) return versioned;
  const r = new Reader(true);
  const o = r.object(raw, '', ['v', 'fastletPodUid', 'issuedAt']);
  const fastletPodUid = r.string(
    o?.fastletPodUid,
    'fastletPodUid',
    0,
    Number.POSITIVE_INFINITY,
    RE.kubernetesUid,
  );
  r.timestamp(o?.issuedAt, 'issuedAt');
  return r.result({ fastletPodUid } as { fastletPodUid: string });
}

export type BoxContextAnswer =
  | {
      resolved: true;
      box: BoxIdentity;
      placementAttempt: number;
      boxEpoch: string;
      context: SandboxContext;
    }
  | { resolved: false; box: BoxIdentity; reason: string };

/**
 * The control plane's answer to a box lookup, read leniently (a trusted
 * sender): unknown keys are ignored, every known key is checked. It must
 * echo the box that was asked about.
 */
export function readBoxContextAnswer(
  raw: unknown,
): ReadResult<BoxContextAnswer> {
  const versioned = versionProblem<BoxContextAnswer>(raw);
  if (versioned) return versioned;
  const r = new Reader(false);
  const o = raw as Record<string, unknown>;
  const box = readBox(r, o.box, 'box');
  if (o.resolved === true) {
    r.object(raw, '', [
      'v',
      'resolved',
      'box',
      'placementAttempt',
      'boxEpoch',
      'context',
    ]);
    const placementAttempt = r.int(o.placementAttempt, 'placementAttempt', 0);
    const boxEpoch = r.string(o.boxEpoch, 'boxEpoch', 0, 64, RE.boxEpoch);
    const context = readSandboxContext(r, o.context, 'context');
    return r.result({
      resolved: true,
      box,
      placementAttempt,
      boxEpoch,
      context,
    } as BoxContextAnswer);
  }
  if (o.resolved === false) {
    r.object(raw, '', ['v', 'resolved', 'box', 'reason']);
    const reason = r.oneOf(o.reason, 'reason', C.boxContextUnresolvedReasons);
    return r.result({ resolved: false, box, reason } as BoxContextAnswer);
  }
  r.bad('resolved');
  return r.result(undefined as unknown as BoxContextAnswer);
}

// ═══════════════════════════════════════════════════════════════════════════
// Sequencing the parts of one leg (the contract's rule, as code)
// ═══════════════════════════════════════════════════════════════════════════

export interface LegSequenceState {
  /** The last part seen; -1 before any. */
  lastPart: number;
  lastMode: 'none' | 'precheck' | InspectBody['mode'];
  /** Where the next window or stream slice must start. */
  nextOffset: number;
  finished: boolean;
}

export const INITIAL_LEG_SEQUENCE: LegSequenceState = {
  lastPart: -1,
  lastMode: 'none',
  nextOffset: 0,
  finished: false,
};

function partLength(body: InspectBody): number {
  return body.mode === 'opaque' ||
    body.mode === 'precheck' ||
    body.mode === 'aborted'
    ? 0
    : sliceBytes(body);
}

/** A part with no body is a complete leg; a pre-check never is. */
function isFinalPart(body: InspectBody | undefined): boolean {
  if (body === undefined) return true;
  if (body.mode === 'precheck') return false;
  if (body.mode === 'aborted') return true;
  return body.mode === 'whole' || body.mode === 'opaque' ? true : body.final;
}

function modeFollows(
  last: LegSequenceState['lastMode'],
  next: InspectBody['mode'],
): boolean {
  if (last === 'none' || last === 'precheck') return true;
  if (next === 'opaque') return false;
  if (last === next) return next !== 'whole';
  return last === 'prefix' && next === 'stream';
}

/**
 * The next state of a leg after `part`, or the rule it breaks. `body` is
 * undefined for a part with no body: a complete bodiless leg. A pre-check is
 * the body `{mode: 'precheck'}`, on part 0 only, never final.
 */
export function nextPartCheck(
  state: LegSequenceState,
  part: number,
  body: InspectBody | undefined,
): { ok: true; state: LegSequenceState } | { ok: false; rule: string } {
  if (state.finished) return { ok: false, rule: 'part_after_final' };
  if (part !== state.lastPart + 1) {
    return { ok: false, rule: 'part_out_of_order' };
  }
  if (body === undefined || body.mode === 'precheck') {
    if (part !== C.bodySequencing.preCheckPart) {
      return {
        ok: false,
        rule:
          body === undefined
            ? 'bodiless_part_after_first'
            : 'precheck_after_first',
      };
    }
    return {
      ok: true,
      state: {
        lastPart: part,
        lastMode: body === undefined ? 'none' : 'precheck',
        nextOffset: 0,
        finished: body === undefined,
      },
    };
  }
  if (body.mode === 'aborted') {
    if (part === C.bodySequencing.preCheckPart) {
      return { ok: false, rule: 'aborted_first' };
    }
    return {
      ok: true,
      state: { ...state, lastPart: part, lastMode: 'aborted', finished: true },
    };
  }
  if (!modeFollows(state.lastMode, body.mode)) {
    return { ok: false, rule: 'mode_change_not_allowed' };
  }
  if (
    body.mode === 'stream' &&
    state.lastMode === 'prefix' &&
    state.nextOffset !== C.limits.windowBytes
  ) {
    return { ok: false, rule: 'handover_before_full_window' };
  }
  if (body.mode === 'window' || body.mode === 'stream') {
    const expected =
      body.mode === 'stream' && state.lastMode === 'prefix'
        ? C.limits.windowBytes
        : state.nextOffset;
    if (body.offset !== expected) return { ok: false, rule: 'offset_gap' };
  }
  const end =
    body.mode === 'window' || body.mode === 'stream'
      ? body.offset + partLength(body)
      : partLength(body);
  return {
    ok: true,
    state: {
      lastPart: part,
      lastMode: body.mode,
      nextOffset: end,
      finished: isFinalPart(body),
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// State: contexts, box mappings, open legs (bounded, per instance)
// ═══════════════════════════════════════════════════════════════════════════

interface HeldContext {
  context: SandboxContext;
  loadedAt: number;
}

interface PendingFacts {
  quarantine?: SandboxContext['quarantine'];
  refusedHosts?: SandboxContext['refusedHosts'];
  at: number;
}

/**
 * A cached box mapping, bound to the owner the control plane named: it is
 * used only with a context of the same sandbox, organization and agent.
 */
export interface BoxMapping {
  fastletPodUid: string;
  sandboxId: string;
  orgId: string;
  agentId: string;
  boxEpoch: string;
  placementAttempt: number;
  at: number;
}

interface OpenLeg {
  state: LegSequenceState;
  boxKey: string;
  openedAt: number;
  touchedAt: number;
  /** The end of the last slice's text, evaluated again with the next one. */
  tail: string;
}

type Limits = typeof INSPECTION_SERVICE_LIMITS;

/** A Map used as an LRU: `touch` moves a key to the newest end. */
function touch<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value as K;
    map.delete(oldest);
  }
}

function boxKeyOf(box: BoxIdentity): string {
  return `${box.fastletPodUid}|${box.clientIp}`;
}

/** The higher-revision of two copies of one fact (the held one on a tie). */
function newer<T extends { revision: number }>(
  held: T | undefined,
  other: T | undefined,
): T | undefined {
  if (!held) return other;
  if (!other) return held;
  return other.revision > held.revision ? other : held;
}

function sameOwner(
  a: { orgId: string; agentId: string },
  b: { orgId: string; agentId: string },
): boolean {
  return a.orgId === b.orgId && a.agentId === b.agentId;
}

/**
 * The slice text a leg carries into its next part's evaluation, as a copy
 * of its own: a substring would keep the whole slice it came from alive (up
 * to a window) for as long as the leg is open.
 */
function tailOf(text: string, chars: number): string {
  const end = text.length > chars ? text.slice(text.length - chars) : text;
  return Buffer.from(end, 'utf16le').toString('utf16le');
}

/** The bytes a carried tail holds (two per UTF-16 code unit). */
function tailBytes(tail: string): number {
  return tail.length * 2;
}

export type LegAdvance =
  | { ok: true; finished: boolean; overlap: string; closedNothing?: true }
  | { ok: false; rule: string };

export class InspectionState {
  readonly contexts = new Map<string, HeldContext>();
  readonly pending = new Map<string, PendingFacts>();
  readonly boxMap = new Map<string, BoxMapping>();
  /** Open legs only: a finished leg keeps no state. */
  readonly legs = new Map<string, OpenLeg>();
  private readonly legsByBox = new Map<string, Set<string>>();
  private readonly podGeneration = new Map<string, number>();
  readonly lookups = new Map<string, Promise<LookupResult>>();
  /** Bytes of requests not yet authenticated, counted as they arrive. */
  unauthenticatedBytes = 0;
  /** Bytes of authenticated requests still being worked on. */
  authenticatedBytes = 0;
  /** Bytes held by open legs' carried tails, against `maxRetainedTailBytes`. */
  retainedTailBytes = 0;
  private lastSweep = 0;

  constructor(readonly limits: Limits = INSPECTION_SERVICE_LIMITS) {}

  // ── request bytes ────────────────────────────────────────────────────

  reserveUnauthenticated(bytes: number): boolean {
    if (
      this.unauthenticatedBytes + bytes >
      this.limits.maxUnauthenticatedBytes
    ) {
      return false;
    }
    this.unauthenticatedBytes += bytes;
    return true;
  }

  releaseUnauthenticated(bytes: number): void {
    this.unauthenticatedBytes = Math.max(0, this.unauthenticatedBytes - bytes);
  }

  reserveAuthenticated(bytes: number): boolean {
    if (this.authenticatedBytes + bytes > this.limits.maxAuthenticatedBytes) {
      return false;
    }
    this.authenticatedBytes += bytes;
    return true;
  }

  releaseAuthenticated(bytes: number): void {
    this.authenticatedBytes = Math.max(0, this.authenticatedBytes - bytes);
  }

  // ── contexts ─────────────────────────────────────────────────────────

  /** The context held for a sandbox when it is loaded and fresh. */
  freshContext(sandboxId: string, now: number): SandboxContext | null {
    const held = this.contexts.get(sandboxId);
    if (!held) return null;
    if (now - held.loadedAt > C.sandboxContextRules.cacheSeconds * 1000) {
      return null;
    }
    return held.context;
  }

  heldContext(sandboxId: string): HeldContext | undefined {
    return this.contexts.get(sandboxId);
  }

  /**
   * Forget a sandbox's context and every mapping that names it (an owner
   * conflict: fail closed, and ask the control plane again).
   */
  evictSandbox(sandboxId: string): void {
    this.contexts.delete(sandboxId);
    this.pending.delete(sandboxId);
    for (const [key, mapping] of [...this.boxMap]) {
      if (mapping.sandboxId === sandboxId) this.boxMap.delete(key);
    }
  }

  /**
   * Take a pulled context. Each fact keeps the higher revision of what was
   * pulled, what was held and what was pushed before the pull (revisions
   * are allocated by the control plane's database, so the higher one is the
   * newer truth). A pulled context naming a sandbox held for another
   * organization or agent is a conflict: both are forgotten (the held
   * context and every mapping to it), and the caller blocks.
   */
  mergePulled(pulled: SandboxContext, now: number): { conflict: boolean } {
    const held = this.contexts.get(pulled.sandboxId);
    if (held && !sameOwner(held.context, pulled)) {
      this.evictSandbox(pulled.sandboxId);
      return { conflict: true };
    }
    const pending = this.pending.get(pulled.sandboxId);
    this.pending.delete(pulled.sandboxId);
    const quarantine = newer(
      newer(pulled.quarantine, held?.context.quarantine),
      pending?.quarantine,
    ) as SandboxContext['quarantine'];
    const refusedHosts = newer(
      newer(pulled.refusedHosts, held?.context.refusedHosts),
      pending?.refusedHosts,
    ) as SandboxContext['refusedHosts'];
    touch(
      this.contexts,
      pulled.sandboxId,
      { context: { ...pulled, quarantine, refusedHosts }, loadedAt: now },
      this.limits.maxContexts,
    );
    return { conflict: false };
  }

  /**
   * Apply one pushed fact. Applied only when its revision is above the one
   * held for that fact (loaded or pending); the other fact is never touched.
   * Returns whether it applied and the revision now held for that fact.
   */
  applyFact(
    sandboxId: string,
    fact: 'quarantine',
    value: SandboxContext['quarantine'],
    now: number,
  ): { applied: boolean; heldRevision: number };
  applyFact(
    sandboxId: string,
    fact: 'refusedHosts',
    value: SandboxContext['refusedHosts'],
    now: number,
  ): { applied: boolean; heldRevision: number };
  applyFact(
    sandboxId: string,
    fact: 'quarantine' | 'refusedHosts',
    value: SandboxContext['quarantine'] | SandboxContext['refusedHosts'],
    now: number,
  ): { applied: boolean; heldRevision: number } {
    const held = this.contexts.get(sandboxId);
    if (held) {
      const current = held.context[fact];
      if (value.revision <= current.revision) {
        return { applied: false, heldRevision: current.revision };
      }
      // A push refreshes the context (the contract's cache rule).
      touch(
        this.contexts,
        sandboxId,
        { context: { ...held.context, [fact]: value }, loadedAt: now },
        this.limits.maxContexts,
      );
      return { applied: true, heldRevision: value.revision };
    }
    // Not loaded: keep the fact for the next pull. It loads nothing on its
    // own (it names no agent), so the box stays blocked until that pull.
    const pending = this.pending.get(sandboxId) ?? { at: now };
    const current = pending[fact];
    if (current && value.revision <= current.revision) {
      return { applied: false, heldRevision: current.revision };
    }
    touch(
      this.pending,
      sandboxId,
      { ...pending, [fact]: value, at: now },
      this.limits.maxPendingFacts,
    );
    return { applied: true, heldRevision: value.revision };
  }

  // ── box mappings ─────────────────────────────────────────────────────

  /**
   * The context for a box from the cache: only when the mapping (5 s) and
   * the context (60 s) are both fresh and the context's owner is the one
   * the mapping was made for. A mapping whose context has another owner is
   * dropped, so the box is pulled again.
   */
  cachedContext(
    box: BoxIdentity,
    now: number,
  ): { context: SandboxContext; mapping: BoxMapping } | null {
    const key = boxKeyOf(box);
    const mapping = this.boxMap.get(key);
    if (!mapping) return null;
    if (now - mapping.at > C.sandboxContextRules.boxMapCacheSeconds * 1000) {
      return null;
    }
    const context = this.freshContext(mapping.sandboxId, now);
    if (!context) return null;
    if (!sameOwner(context, mapping)) {
      this.boxMap.delete(key);
      return null;
    }
    return { context, mapping };
  }

  generation(fastletPodUid: string): number {
    return this.podGeneration.get(fastletPodUid) ?? 0;
  }

  /** Cache a mapping, unless the pod was evicted since the lookup began. */
  remember(box: BoxIdentity, mapping: BoxMapping, generation: number): void {
    if (this.generation(box.fastletPodUid) !== generation) return;
    touch(this.boxMap, boxKeyOf(box), mapping, this.limits.maxBoxMappings);
  }

  /** Forget every mapping of a pod; a lookup now in flight is not joined. */
  evictPod(fastletPodUid: string): void {
    touch(
      this.podGeneration,
      fastletPodUid,
      this.generation(fastletPodUid) + 1,
      this.limits.maxBoxMappings,
    );
    for (const key of [...this.boxMap.keys()]) {
      if (key.startsWith(`${fastletPodUid}|`)) this.boxMap.delete(key);
    }
  }

  // ── open legs ────────────────────────────────────────────────────────

  /**
   * Whether an open leg has outlived its time. Every leg is bounded by the
   * contract's longest open leg from its first part. A leg whose last part
   * carried data is also forgotten after `openLegIdleMs` with no part; a
   * pre-checked leg is not, because its body streams with no part between
   * the pre-check and the final one (a git push, a bulk upload).
   */
  private expired(leg: OpenLeg, now: number): boolean {
    if (now - leg.openedAt > this.limits.maxOpenLegMs) return true;
    if (leg.state.lastMode === 'precheck') return false;
    return now - leg.touchedAt > this.limits.openLegIdleMs;
  }

  dropLeg(key: string): void {
    const leg = this.legs.get(key);
    if (!leg) return;
    this.legs.delete(key);
    this.retainedTailBytes = Math.max(
      0,
      this.retainedTailBytes - tailBytes(leg.tail),
    );
    const set = this.legsByBox.get(leg.boxKey);
    set?.delete(key);
    if (set && set.size === 0) this.legsByBox.delete(leg.boxKey);
  }

  private sweep(now: number): void {
    if (now - this.lastSweep < 30_000) return;
    this.lastSweep = now;
    for (const [key, leg] of [...this.legs]) {
      if (this.expired(leg, now)) this.dropLeg(key);
    }
  }

  /**
   * Check and record one part of a leg, synchronously (no await between the
   * check and the write, so two copies of a part cannot both pass). A
   * finished or refused leg is dropped. A new open leg past its box's cap,
   * or past the total, is refused: an open leg is never pushed out by
   * another. Returns the text carried over from the previous slice, which
   * the caller evaluates in front of this one.
   */
  advanceLeg(
    key: string,
    boxKey: string,
    part: number,
    body: InspectBody | undefined,
    now: number,
  ): LegAdvance {
    this.sweep(now);
    let leg = this.legs.get(key);
    if (leg && this.expired(leg, now)) {
      this.dropLeg(key);
      leg = undefined;
    }
    if (body?.mode === 'aborted' && !leg && part > 0) {
      // A closing part for a leg not held here (finished, refused, expired
      // or never seen) has nothing to close.
      return { ok: true, finished: true, overlap: '', closedNothing: true };
    }
    const next = nextPartCheck(leg?.state ?? INITIAL_LEG_SEQUENCE, part, body);
    if (!next.ok) {
      this.dropLeg(key);
      return next;
    }
    const continuing =
      body !== undefined && (body.mode === 'window' || body.mode === 'stream');
    const overlap = continuing && leg ? leg.tail : '';
    if (next.state.finished) {
      this.dropLeg(key);
      return { ok: true, finished: true, overlap };
    }
    if (!leg && !this.roomForNewLeg(boxKey, now)) {
      return {
        ok: false,
        rule:
          (this.legsByBox.get(boxKey)?.size ?? 0) >=
          this.limits.maxOpenLegsPerBox
            ? 'too_many_open_legs_for_box'
            : 'too_many_open_legs',
      };
    }
    // Only slices that a later slice continues carry a tail.
    const tail =
      body &&
      (body.mode === 'prefix' ||
        body.mode === 'window' ||
        body.mode === 'stream')
        ? tailOf(sliceText(body), this.limits.windowOverlapChars)
        : '';
    const previous = leg ? tailBytes(leg.tail) : 0;
    if (
      this.retainedTailBytes - previous + tailBytes(tail) >
      this.limits.maxRetainedTailBytes
    ) {
      this.dropLeg(key);
      return { ok: false, rule: 'overlap_budget' };
    }
    this.retainedTailBytes += tailBytes(tail) - previous;
    this.legs.set(key, {
      state: next.state,
      boxKey,
      openedAt: leg?.openedAt ?? now,
      touchedAt: now,
      tail,
    });
    let owned = this.legsByBox.get(boxKey);
    if (!owned) {
      owned = new Set();
      this.legsByBox.set(boxKey, owned);
    }
    owned.add(key);
    return { ok: true, finished: false, overlap };
  }

  /**
   * Whether a new open leg fits. At its box's cap, the box's own oldest
   * pre-checked leg that has had no part for `openLegIdleMs` is reclaimed
   * (its sender likely gave up without closing it); never another box's
   * leg, and never one with recent activity. Past the total, refused.
   */
  private roomForNewLeg(boxKey: string, now: number): boolean {
    const own = this.legsByBox.get(boxKey);
    if (own && own.size >= this.limits.maxOpenLegsPerBox) {
      let reclaimed = false;
      for (const key of own) {
        const leg = this.legs.get(key);
        if (
          leg &&
          leg.state.lastMode === 'precheck' &&
          now - leg.touchedAt > this.limits.openLegIdleMs
        ) {
          this.dropLeg(key);
          reclaimed = true;
          break;
        }
      }
      if (!reclaimed) return false;
    }
    return this.legs.size < this.limits.maxOpenLegs;
  }

  legCount(boxKey?: string): number {
    return boxKey === undefined
      ? this.legs.size
      : (this.legsByBox.get(boxKey)?.size ?? 0);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Signed requests
// ═══════════════════════════════════════════════════════════════════════════

export interface RuntimeKeys {
  cluster: string;
  worker: string;
  managementUrl: string;
  /**
   * The canonical authority of this service's own public origin
   * (`RUNTIME_INSPECTION_PUBLIC_ORIGIN`, C2 version 11): a leg verifies
   * only when signed for it. Never taken from the request.
   */
  authority: string;
}

/**
 * The keys and the control plane's address, or why the service cannot run.
 * Two equal keys are refused: a key held in every egress pod must never
 * verify a control-plane push.
 */
export function readRuntimeKeys(
  env: Record<string, string | undefined> = process.env,
): { ok: true; keys: RuntimeKeys } | { ok: false; problem: string } {
  const cluster = env[C.principals.cluster.publicKey]?.trim() ?? '';
  const worker = env[C.principals.worker.publicKey]?.trim() ?? '';
  const managementUrl = env.MANAGEMENT_URL?.replace(/\/v1\/?$/, '') ?? '';
  if (!RE.publicKey.test(cluster)) return { ok: false, problem: 'cluster_key' };
  if (!RE.publicKey.test(worker)) return { ok: false, problem: 'worker_key' };
  if (cluster.toLowerCase() === worker.toLowerCase()) {
    return { ok: false, problem: 'keys_not_distinct' };
  }
  if (!managementUrl) return { ok: false, problem: 'management_url' };
  const origin = env[C.publicOriginVar]?.trim() ?? '';
  const authority = origin ? canonicalAuthority(origin) : null;
  if (authority === null) return { ok: false, problem: 'public_origin' };
  return { ok: true, keys: { cluster, worker, managementUrl, authority } };
}

type SignatureCheck =
  | { ok: true; principalId: string; digest: string }
  | { ok: false; reason: string };

/**
 * Verify a request signed by the one principal that signs `message`, with
 * that principal's own headers and key: an inspection leg only by the
 * cluster key, a push only by the control plane's key. An inspection leg is
 * destination-bound (C2 version 11): `v2:<ts ms>:<sig>` over
 * `v2|principalId|METHOD|authority|path+query|ts|sha256(body)`, where
 * `authority` is this service's own configured origin, never the request's
 * Host; a `v1` leg is refused, with no fallback. A push keeps the Verifier's
 * own request signature (`v1`, over `v1|principalId|METHOD|path+query|ts|
 * sha256(body)`). Both have the 60 s skew.
 */
async function verifySigned(
  c: Context,
  message: ReadMessage,
  keys: RuntimeKeys,
  body: Uint8Array,
  now: number,
): Promise<SignatureCheck> {
  const signer = C.messageSigners[message].signer;
  if (signer !== 'cluster' && signer !== 'worker') {
    return { ok: false, reason: 'not_inbound' };
  }
  const principal = C.principals[signer as SignerKind];
  const principalId = c.req.header(principal.headers.principalId) ?? '';
  if (
    principalId.length < 1 ||
    principalId.length > 128 ||
    !RE.principalId.test(principalId)
  ) {
    return { ok: false, reason: 'principal_id' };
  }
  const url = new URL(c.req.url);
  const path = `${url.pathname}${url.search}`;
  const header = c.req.header(principal.headers.signature);
  if (C.signatureSchemes[signer] === 'v2') {
    return verifyLegSignatureV2({
      header,
      principalId,
      method: c.req.method,
      path,
      body,
      authority: keys.authority,
      publicKeyHex: keys.cluster,
      now,
    });
  }
  const result = await verifyVerifierRequest({
    headerValue: header,
    verifierId: principalId,
    method: c.req.method,
    path,
    body,
    publicKeyHex: keys.worker,
    now,
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  return { ok: true, principalId, digest: result.requestDigest };
}

/** The `v2` check of an inspection leg (C2 `REQUEST_SIGNATURE_V2`). */
export async function verifyLegSignatureV2(input: {
  header: string | undefined;
  principalId: string;
  method: string;
  path: string;
  body: Uint8Array;
  authority: string;
  publicKeyHex: string;
  now: number;
}): Promise<SignatureCheck> {
  const v2 = C.requestSignatureV2;
  const header = input.header ?? '';
  if (!new RegExp(v2.headerPattern).test(header)) {
    return {
      ok: false,
      reason:
        /^v[0-9]+:/i.test(header) && !header.startsWith('v2:')
          ? 'scheme_refused'
          : 'malformed',
    };
  }
  const [, ts, sig] = header.split(':');
  const timestamp = Number(ts);
  if (Math.abs(input.now - timestamp) > v2.maxSkewMs) {
    return { ok: false, reason: 'stale' };
  }
  const signingString = [
    'v2',
    input.principalId,
    input.method.toUpperCase(),
    input.authority,
    input.path,
    String(timestamp),
    sha256Hex(input.body),
  ].join('|');
  const valid = await verifyEnvelope(
    signingString,
    sig.toLowerCase(),
    input.publicKeyHex,
  );
  return valid
    ? {
        ok: true,
        principalId: input.principalId,
        digest: sha256Hex(signingString),
      }
    : { ok: false, reason: 'bad_signature' };
}

// ═══════════════════════════════════════════════════════════════════════════
// Alerts and logs: names and counts, never values
// ═══════════════════════════════════════════════════════════════════════════

/** A key path, list of paths or code, made safe for a log line. */
function safeToken(value: string, max = 64): string {
  return value.replace(/[^A-Za-z0-9._(),-]/g, '?').slice(0, max);
}

function alert(
  kind: string,
  fields: Record<string, string | number | boolean>,
) {
  const parts = Object.entries(fields).map(
    ([k, v]) => `${k}=${typeof v === 'string' ? safeToken(v, 256) : v}`,
  );
  console.error(`[runtime-inspect] ALERT ${kind} ${parts.join(' ')}`);
}

// ═══════════════════════════════════════════════════════════════════════════
// Verdicts
// ═══════════════════════════════════════════════════════════════════════════

export function serviceBlock(
  reasonCode: string,
  responseLevel: 'block' | 'quarantine' = 'block',
): InspectVerdict {
  return {
    v: 1,
    verdict: 'block',
    responseLevel,
    reasonCode,
    appliedPolicies: 0,
  };
}

function allowNothingChecked(policyVersion?: string): InspectVerdict {
  return {
    v: 1,
    verdict: 'allow',
    responseLevel: 'allow',
    appliedPolicies: 0,
    ...versionField(policyVersion),
  };
}

function versionField(version: string | undefined) {
  return version && version.length <= 128 ? { policyVersion: version } : {};
}

/** The contract's verdict for a policy evaluation; a mismatch blocks. */
export function toInspectVerdict(v: ContentEvaluateResponse): InspectVerdict {
  const verdict = verdictForResponseLevel(v.responseLevel);
  const common = {
    v: 1 as const,
    appliedPolicies: Math.max(0, Math.trunc(v.appliedPolicies)),
    ...versionField(v.policyVersion),
  };
  const policy = v.policy ? { policy: v.policy.slice(0, 256) } : {};
  if (verdict !== v.result) return serviceBlock(REASON.serviceError);
  if (verdict === 'allow') {
    return { ...common, verdict: 'allow', responseLevel: 'allow' };
  }
  if (verdict === 'flag') {
    return {
      ...common,
      verdict: 'flag',
      responseLevel: v.responseLevel as 'flag' | 'redact',
      ...policy,
    };
  }
  const retry =
    typeof v.retryAfter === 'number' && Number.isFinite(v.retryAfter)
      ? {
          retryAfterSeconds: Math.min(
            3_600,
            Math.max(1, Math.ceil(v.retryAfter)),
          ),
        }
      : {};
  return {
    ...common,
    verdict: 'block',
    responseLevel: v.responseLevel as 'block' | 'quarantine' | 'rate_limit',
    reasonCode: (v.reasonCode || 'spellguard_policy_block').slice(0, 128),
    ...policy,
    ...retry,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Before any body is read
// ═══════════════════════════════════════════════════════════════════════════

const SIGNATURE_SHAPES = {
  v1: /^v1:([0-9]{1,16}):[0-9a-f]{128}$/,
  v2: /^v2:([0-9]{1,16}):[0-9a-fA-F]{128}$/,
} as const;

/**
 * What can be checked of a signed request before its body is read: the
 * signer's two headers are present and well formed in the signer's scheme
 * (`v2` for an inspection leg, C2 version 11; a `v1` leg is refused here,
 * unread), and the timestamp is inside the skew window. A request that
 * fails is refused unread, so it holds nothing. (A well-formed header can
 * still be forged; the signature itself is checked once the body is in.)
 */
export function preAuthProblem(
  headers: { principalId: string | undefined; signature: string | undefined },
  now: number,
  scheme: 'v1' | 'v2',
): string | null {
  const id = headers.principalId ?? '';
  if (id.length < 1 || id.length > 128 || !RE.principalId.test(id)) {
    return 'principal_id';
  }
  const match = SIGNATURE_SHAPES[scheme].exec(headers.signature ?? '');
  if (!match) {
    const tag = (headers.signature ?? '').split(':', 1)[0];
    return /^v[0-9]+$/i.test(tag) && tag !== scheme
      ? 'scheme_refused'
      : 'signature_shape';
  }
  if (Math.abs(now - Number(match[1])) > VERIFIER_REQUEST_MAX_SKEW_MS) {
    return 'stale';
  }
  return null;
}

class ReadRefused extends Error {
  constructor(readonly status: 413 | 503) {
    super('read refused');
  }
}

/**
 * Read a body, counting each chunk against the unauthenticated budget as it
 * arrives (never the declared length up front), stopping past `max`, and
 * stopping at once when `signal` aborts. Whatever was counted is released
 * when the read fails or is aborted; on success the caller owns `held`.
 */
async function readCounted(
  request: Request,
  max: number,
  state: InspectionState,
  signal: AbortSignal,
): Promise<{ bytes: Buffer; held: number }> {
  if (!request.body) return { bytes: Buffer.alloc(0), held: 0 };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let held = 0;
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new ReadRefused(503));
    signal.addEventListener('abort', () => reject(new ReadRefused(503)), {
      once: true,
    });
  });
  aborted.catch(() => {});
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      if (held + value.byteLength > max) throw new ReadRefused(413);
      if (!state.reserveUnauthenticated(value.byteLength)) {
        throw new ReadRefused(503);
      }
      held += value.byteLength;
      chunks.push(value);
    }
    return { bytes: Buffer.concat(chunks), held };
  } catch (error) {
    state.releaseUnauthenticated(held);
    await reader.cancel().catch(() => {});
    throw error instanceof ReadRefused ? error : new ReadRefused(413);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // A cancelled read may still hold the lock; nothing more to free.
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// The box lookup (the pull)
// ═══════════════════════════════════════════════════════════════════════════

type LookupResult =
  | {
      ok: true;
      sandboxId: string;
      orgId: string;
      agentId: string;
      boxEpoch: string;
    }
  | { ok: false; reason: string };

async function readCappedText(
  response: Response,
  max: number,
): Promise<string | null> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The box lookup's request body, as the route writes it. */
export function boxContextQuery(box: BoxIdentity): string {
  return JSON.stringify({
    v: C.wireVersion,
    box: { fastletPodUid: box.fastletPodUid, clientIp: box.clientIp },
  });
}

/**
 * One box lookup request: the answer's text (null when over the cap), a
 * status other than 200, or no answer at all (a network error, or the
 * attempt's own timeout, before or while the answer was read).
 */
async function askOnce(
  state: InspectionState,
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
  deps: Deps,
): Promise<
  { kind: 'text'; text: string | null } | { kind: 'status' } | { kind: 'none' }
> {
  try {
    const response = await deps.fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return { kind: 'status' };
    }
    const text = await readCappedText(
      response,
      state.limits.maxLookupAnswerBytes,
    );
    return { kind: 'text', text };
  } catch {
    return { kind: 'none' };
  }
}

/**
 * Pull a box's context. A request that got no answer is retried once, when
 * the retry still ends by `lookupBy` (a `performance.now()` time inside the
 * leg's deadline, keeping time for the work after the lookup): the first
 * request a cold worker isolate serves can outlast the lookup's timeout.
 * Every answer stands as given, unknown included, and nothing is cached
 * unless the box resolved.
 */
async function pullBox(
  state: InspectionState,
  keys: RuntimeKeys,
  box: BoxIdentity,
  generation: number,
  lookupBy: number,
  deps: Deps,
): Promise<LookupResult> {
  const url = `${keys.managementUrl}${C.workerApiMount}${C.paths.boxContext}`;
  const body = boxContextQuery(box);
  const limits = state.limits;
  // Signed per request: the worker refuses a replayed signature.
  const ask = async (timeoutMs: number) => {
    let headers: Record<string, string>;
    try {
      headers = await signRequest('POST', url, body);
    } catch {
      return { kind: 'unsigned' } as const;
    }
    return askOnce(state, url, body, headers, timeoutMs, deps);
  };
  let asked = await ask(limits.boxLookupTimeoutMs);
  if (asked.kind === 'none') {
    const left = lookupBy - performance.now() - limits.boxLookupRetryDelayMs;
    if (left >= limits.boxLookupMinAttemptMs) {
      console.warn(
        `[runtime-inspect] box lookup got no answer pod=${box.fastletPodUid}; retrying once`,
      );
      await new Promise((r) => setTimeout(r, limits.boxLookupRetryDelayMs));
      const timeoutMs = Math.min(
        limits.boxLookupTimeoutMs,
        Math.max(1, Math.floor(lookupBy - performance.now())),
      );
      asked = await ask(timeoutMs);
    }
  }
  if (asked.kind === 'unsigned' || asked.kind === 'none') {
    return { ok: false, reason: 'lookup_failed' };
  }
  if (asked.kind === 'status') return { ok: false, reason: 'lookup_status' };
  const answerText = asked.text;
  if (answerText === null) return { ok: false, reason: 'lookup_too_large' };
  let raw: unknown;
  try {
    raw = JSON.parse(answerText);
  } catch {
    return { ok: false, reason: 'lookup_not_json' };
  }
  const answer = readBoxContextAnswer(raw);
  if (!answer.ok) return { ok: false, reason: 'lookup_unreadable' };
  const a = answer.value;
  if (
    a.box.fastletPodUid !== box.fastletPodUid ||
    a.box.clientIp !== box.clientIp
  ) {
    return { ok: false, reason: 'lookup_box_mismatch' };
  }
  if (!a.resolved) return { ok: false, reason: a.reason };
  const now = deps.now();
  const merged = state.mergePulled(a.context, now);
  if (merged.conflict) {
    alert('sandbox_owner_conflict', { sandbox: a.context.sandboxId });
    return { ok: false, reason: 'sandbox_owner_conflict' };
  }
  state.remember(
    box,
    {
      fastletPodUid: box.fastletPodUid,
      sandboxId: a.context.sandboxId,
      orgId: a.context.orgId,
      agentId: a.context.agentId,
      boxEpoch: a.boxEpoch,
      placementAttempt: a.placementAttempt,
      at: now,
    },
    generation,
  );
  return {
    ok: true,
    sandboxId: a.context.sandboxId,
    orgId: a.context.orgId,
    agentId: a.context.agentId,
    boxEpoch: a.boxEpoch,
  };
}

/**
 * The sandbox and its context for a box: from the cache when the mapping
 * (5 s) and the context (60 s) are fresh and of one owner, otherwise pulled
 * now, one pull per box and eviction generation at a time (a leg that comes
 * after an eviction never joins a pull begun before it; a leg that joins one
 * keeps the retry budget of the leg that began it, which started no later).
 * Unknown, stale, ambiguous or conflicting means no context.
 */
async function resolveBox(
  state: InspectionState,
  keys: RuntimeKeys,
  box: BoxIdentity,
  lookupBy: number,
  deps: Deps,
): Promise<
  | { ok: true; context: SandboxContext; boxEpoch: string }
  | { ok: false; reason: string }
> {
  const cached = state.cachedContext(box, deps.now());
  if (cached) {
    return {
      ok: true,
      context: cached.context,
      boxEpoch: cached.mapping.boxEpoch,
    };
  }
  const generation = state.generation(box.fastletPodUid);
  const key = `${boxKeyOf(box)}|${generation}`;
  let lookup = state.lookups.get(key);
  if (!lookup) {
    lookup = pullBox(state, keys, box, generation, lookupBy, deps).finally(
      () => {
        state.lookups.delete(key);
      },
    );
    state.lookups.set(key, lookup);
  }
  const result = await lookup;
  if (!result.ok) return result;
  const context = state.freshContext(result.sandboxId, deps.now());
  if (!context) return { ok: false, reason: 'context_not_loaded' };
  if (!sameOwner(context, result)) {
    return { ok: false, reason: 'sandbox_owner_conflict' };
  }
  return { ok: true, context, boxEpoch: result.boxEpoch };
}

// ═══════════════════════════════════════════════════════════════════════════
// What a leg is evaluated on
// ═══════════════════════════════════════════════════════════════════════════

/**
 * The text of a slice: as sent, or the bytes of a base64 slice, lossily
 * (a default decoder replaces what is not UTF-8 rather than throwing).
 */
function sliceText(body: DataBody): string {
  return body.encoding === 'utf8'
    ? body.data
    : new TextDecoder().decode(Buffer.from(body.data, 'base64'));
}

function sliceBuffer(body: DataBody): Buffer {
  return body.encoding === 'utf8'
    ? Buffer.from(body.data, 'utf8')
    : Buffer.from(body.data, 'base64');
}

/** A model request's parts, read by the shared wire-format parsers. */
function modelRequestParts(
  kind: EndpointKind,
  raw: Buffer,
): { parts: ContentPart[]; refused?: string } {
  if (kind === 'anthropic-messages' || kind === 'openai-responses') {
    const read = readWireRequest(kind, raw, undefined);
    return { parts: read.parts, refused: read.refused };
  }
  if (jsonNestingExceeds(raw.toString('utf8'), WIRE_MAX_NESTING)) {
    throw new Error('nesting');
  }
  const parsed = parseRequest(kind, raw);
  const parts: ContentPart[] = [...parsed.current, ...parsed.history].map(
    ({ type, value }) => ({ type, value }),
  );
  const unread = unreadRequestText(kind, parsed);
  if (unread) parts.push({ type: 'text', value: unread });
  return { parts };
}

/** A model response's parts, as the gateway reads them. */
function modelResponseParts(kind: EndpointKind, raw: Buffer): ContentPart[] {
  const assembler = new ResponseAssembler(kind, { readEveryCopy: true });
  assembler.push(raw, true);
  const parts = assembler.parts();
  return parts.length > 0 ? parts : assembler.fallbackParts();
}

/**
 * The content one part is evaluated on. Model traffic is read with the
 * shared parsers when the part holds a whole request or a coherent response
 * prefix; anything they cannot read is evaluated as plain text, so nothing
 * is skipped. A request to a non-model host is also evaluated on its
 * request line (method, address, path and query), once, on part 0. A
 * subscription login leg is evaluated on nothing: its path and body may hold
 * the user's own login token. A window or stream slice is evaluated with
 * `overlap`, the end of the previous slice, in front.
 */
export function legContent(
  req: InspectRequest,
  scope: ContentScope,
  overlap = '',
): { parts: ContentPart[]; refused?: string } {
  const parts: ContentPart[] = [];
  const { destination: d, traffic } = req;
  if (traffic.hostClass === 'subscription_login') return { parts };
  if (scope === 'egress' && req.part === 0) {
    const port =
      (d.scheme === 'https' && d.port === 443) ||
      (d.scheme === 'http' && d.port === 80)
        ? ''
        : `:${d.port}`;
    parts.push({
      type: 'text',
      value: `${d.method} ${d.scheme}://${d.host}${port}${d.path}`,
    });
  }
  const body = traffic.body;
  if (
    !body ||
    body.mode === 'opaque' ||
    body.mode === 'precheck' ||
    body.mode === 'aborted'
  ) {
    return { parts };
  }
  const kind =
    scope === 'llm'
      ? classify({ host: d.host, method: d.method, path: d.path })
      : null;
  if (kind && req.leg === 'request' && body.mode === 'whole') {
    try {
      const read = modelRequestParts(kind, sliceBuffer(body));
      return { parts: [...parts, ...read.parts], refused: read.refused };
    } catch {
      // Not readable as this wire format: evaluated as text below.
    }
  } else if (
    kind &&
    req.leg === 'response' &&
    (body.mode === 'whole' || body.mode === 'prefix')
  ) {
    try {
      return {
        parts: [...parts, ...modelResponseParts(kind, sliceBuffer(body))],
      };
    } catch {
      // As above.
    }
  }
  // A window or stream slice is read with the end of the previous slice in
  // front (`overlap`), so a match across the boundary is seen whole.
  const text = overlap + sliceText(body);
  if (text) parts.push({ type: 'text', value: text });
  return { parts };
}

// ═══════════════════════════════════════════════════════════════════════════
// Rules the strict reader cannot hold alone
// ═══════════════════════════════════════════════════════════════════════════

function mediaType(contentType: string | undefined): string | null {
  if (!contentType) return null;
  return contentType.split(';', 1)[0].trim().toLowerCase() || null;
}

/** The declared charset of a content type, lower case, or null. */
function declaredCharset(contentType: string | undefined): string | null {
  if (!contentType) return null;
  for (const param of contentType.split(';').slice(1)) {
    const [name, ...rest] = param.split('=');
    if (name.trim().toLowerCase() !== 'charset') continue;
    return rest
      .join('=')
      .trim()
      .replace(/^"(.*)"$/, '$1')
      .toLowerCase();
  }
  return null;
}

/**
 * Why a leg breaks a rule of the contract that its schema cannot express,
 * or null. These are the sender's mistakes, so each refuses the leg:
 * - a text slice whose declared charset is not one the contract counts as
 *   text (such a body is never sent as text);
 * - an `opaque` part where none may be: on a flow with an injected
 *   credential it must name a declared protocol whose recognizer matches the
 *   method, path, query and content type; without one it may only end a
 *   bulk binary body on a `bulk` host.
 */
export function legRuleProblem(req: InspectRequest): string | null {
  const body = req.traffic.body;
  if (!body || body.mode === 'precheck' || body.mode === 'aborted') {
    return null;
  }
  if (body.mode !== 'opaque') {
    if (body.encoding === 'utf8') {
      const charset = declaredCharset(req.headers['content-type']);
      if (
        charset !== null &&
        !(C.textCharsets as readonly string[]).includes(charset)
      ) {
        return 'charset_not_text';
      }
    }
    return null;
  }
  const injected =
    req.traffic.injection === 'injected' ||
    req.traffic.injection === 'injected_values_redacted';
  if (!injected) {
    if (body.protocol !== undefined) return 'opaque_protocol_without_injection';
    if (req.traffic.hostClass !== 'bulk') return 'opaque_not_bulk';
    return null;
  }
  if (body.protocol === undefined) return 'opaque_without_protocol';
  const [path, ...query] = req.destination.path.split('?');
  const queryText = query.length > 0 ? query.join('?') : null;
  const contentType = mediaType(req.headers['content-type']);
  const matches = C.binaryProtocolRecognizers[body.protocol].some((r) => {
    if (r.method !== req.destination.method) return false;
    if (!new RegExp(r.pathPattern).test(path)) return false;
    if (
      r.queryPattern === null
        ? queryText !== null
        : queryText === null || !new RegExp(r.queryPattern).test(queryText)
    ) {
      return false;
    }
    if (req.leg === 'request') {
      return (
        r.requestContentType !== null && contentType === r.requestContentType
      );
    }
    return contentType === r.resultContentType;
  });
  return matches ? null : 'opaque_protocol_not_recognized';
}

// ═══════════════════════════════════════════════════════════════════════════
// Matches across a slice boundary
// ═══════════════════════════════════════════════════════════════════════════

type Evaluation = Awaited<ReturnType<typeof evaluateContent>>;
type CheckList = Evaluation['checks'];

/** A check that found something (any level above allow). */
function fired(check: CheckList[number]): boolean {
  return check.responseLevel !== 'allow';
}

function versionOf(cfg: { version?: string }) {
  return cfg.version ? { policyVersion: cfg.version } : {};
}

/**
 * Evaluate the join between the previous slice and this one, for matches
 * that straddle it only. The slice itself was evaluated alone; here the
 * previous slice's end (`overlap`) and this slice's start, each at most
 * `windowOverlapChars`, are evaluated together, and the end alone, by the
 * bindings that keep no state (no rate limit, no stateful engine), so
 * nothing is counted twice. A policy that fires on the join but on neither
 * side alone found a match that straddles the boundary; only those are
 * added. A match wholly inside the previous slice was reported with it, and
 * one wholly inside this slice is reported by its own evaluation.
 */
async function evaluateBoundary(
  body: InspectBody | undefined,
  overlap: string,
  bindings: Parameters<typeof evaluateContent>[3],
  checks: CheckList,
  evaluate: (
    content: ContentPart[],
    selected: Parameters<typeof evaluateContent>[3],
  ) => Promise<Evaluation>,
): Promise<{ checks: CheckList; straddled: boolean; overlapChars: number }> {
  if (!overlap || !body || (body.mode !== 'window' && body.mode !== 'stream')) {
    return { checks, straddled: false, overlapChars: 0 };
  }
  const stateless = bindings.filter(
    (b) =>
      b.effect !== 'rate_limit' && !STATEFUL_POLICY_TYPES.has(b.policyType),
  );
  if (stateless.length === 0) {
    return { checks, straddled: false, overlapChars: overlap.length };
  }
  const head = sliceText(body).slice(
    0,
    INSPECTION_SERVICE_LIMITS.windowOverlapChars,
  );
  const [join, before] = await Promise.all([
    evaluate([{ type: 'text', value: overlap + head }], stateless),
    evaluate([{ type: 'text', value: overlap }], stateless),
  ]);
  const firedBefore = new Set(
    before.checks.filter(fired).map((c) => c.policyId),
  );
  const firedHere = new Set(checks.filter(fired).map((c) => c.policyId));
  const straddling = join.checks.filter(
    (c) =>
      fired(c) && !firedBefore.has(c.policyId) && !firedHere.has(c.policyId),
  );
  if (straddling.length === 0) {
    return { checks, straddled: false, overlapChars: overlap.length };
  }
  const byPolicy = new Map(straddling.map((c) => [c.policyId, c]));
  const merged = checks.map((c) => byPolicy.get(c.policyId) ?? c);
  for (const c of straddling) {
    if (!checks.some((k) => k.policyId === c.policyId)) merged.push(c);
  }
  return { checks: merged, straddled: true, overlapChars: overlap.length };
}

// ═══════════════════════════════════════════════════════════════════════════
// Audit rows
// ═══════════════════════════════════════════════════════════════════════════

type PolicyChecks = NonNullable<Parameters<typeof reportBilateralEvent>[2]>;

/**
 * The checks as a runtime row keeps them: which policy decided what, with
 * each detection's type and confidence only. An engine's message, spans and
 * evidence can quote the content, so they are left out (`check-scrub.ts`).
 */
function checksForRow(checks: PolicyChecks): PolicyChecks {
  return checks.map(scrubCheckForRow);
}

interface LegRecord {
  req: InspectRequest;
  context: SandboxContext;
  boxEpoch: string;
  scope: ContentScope;
  direction: 'inbound' | 'outbound';
  content: string;
  contentParts: number;
  verdict: InspectVerdict;
  checks: PolicyChecks;
  inspected: boolean;
  /** Characters of the previous slice evaluated again with this one. */
  overlapChars?: number;
  refusal?: string;
}

/**
 * One audit row, written against the agent the box map named. It records
 * where the leg went and what was decided, never what it carried: no body,
 * no header value, no query string (only whether there was one).
 *
 * For an organization that is sealed, or whose state is unknown
 * (internal design notes), the row also drops an opaque body's
 * SHA-256, a plain hash of content this Verifier never saw and so can't key,
 * and hands the reporter the full checks, which it seals to the organization
 * before scrubbing them by the same rule as `checksForRow`.
 */
function recordLeg(rec: LegRecord): void {
  const { req, context } = rec;
  const [path, ...query] = req.destination.path.split('?');
  const body = req.traffic.body;
  const loginHost = req.traffic.hostClass === 'subscription_login';
  const correlationId = isValidCorrelationId(req.flowId)
    ? req.flowId
    : undefined;
  const windowed =
    body !== undefined && (body.mode === 'window' || body.mode === 'stream');
  const commitment = makeCommitment(
    context.agentId,
    rec.content,
    correlationId,
  );
  const sealed = rowSealOf(commitment, context.agentId).state !== 'off';
  reportBilateralEvent(
    commitment,
    rec.verdict.responseLevel,
    sealed ? rec.checks : checksForRow(rec.checks),
    rec.direction,
    context.agentId,
    RUNTIME_INSPECT_EVENT_TYPE,
    {
      scope: rec.scope,
      legSource: RUNTIME_INSPECTION_LEG_SOURCE,
      inspected: rec.inspected,
      appliedPolicies: rec.verdict.appliedPolicies,
      verdict: rec.verdict.verdict,
      ...(rec.verdict.verdict === 'block'
        ? { reasonCode: rec.verdict.reasonCode }
        : {}),
      ...(rec.refusal ? { refusal: rec.refusal } : {}),
      organizationId: context.orgId,
      sandboxId: context.sandboxId,
      box: { ...req.box, epoch: rec.boxEpoch },
      flowId: req.flowId,
      leg: req.leg,
      part: req.part,
      hostClass: req.traffic.hostClass,
      ...(req.traffic.injection ? { injection: req.traffic.injection } : {}),
      destination: {
        scheme: req.destination.scheme,
        host: req.destination.host,
        port: req.destination.port,
        method: req.destination.method,
        ...(loginHost ? {} : { path, query: query.length > 0 }),
      },
      ...(req.leg === 'response' ? { status: req.status } : {}),
      body:
        body === undefined
          ? { mode: 'none' }
          : body.mode === 'precheck' || body.mode === 'aborted'
            ? { mode: body.mode }
            : body.mode === 'opaque'
              ? {
                  mode: 'opaque',
                  totalBytes: body.totalBytes,
                  ...(sealed ? {} : { sha256: body.sha256 }),
                  ...(body.protocol ? { protocol: body.protocol } : {}),
                }
              : {
                  mode: body.mode,
                  bytes: sliceBytes(body),
                  final: isFinalPart(body),
                  ...(body.mode === 'window' || body.mode === 'stream'
                    ? { offset: body.offset }
                    : {}),
                },
      ...(windowed
        ? {
            windowed: true,
            overlapChars: rec.overlapChars ?? 0,
            overlapLimitChars: INSPECTION_SERVICE_LIMITS.windowOverlapChars,
          }
        : {}),
      contentParts: rec.contentParts,
      contentChars: rec.content.length,
    },
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// The routes
// ═══════════════════════════════════════════════════════════════════════════

/** The nonce store the runtime already uses for replay defense. */
export interface ReplayStore {
  insertIfAbsent(key: string, timestampMs: number): boolean | Promise<boolean>;
  evictExpired(nowMs: number, ttlMs: number): number | Promise<number>;
}

export type VerifierRuntime = 'node' | 'workers';

/** Which runtime this code runs on (the Workers runtime names itself). */
export function detectRuntime(): VerifierRuntime {
  return typeof navigator !== 'undefined' &&
    (navigator as { userAgent?: string }).userAgent === 'Cloudflare-Workers'
    ? 'workers'
    : 'node';
}

export interface RuntimeInspectionOptions {
  /** The runtime's nonce store (SQLite, DynamoDB or Durable Object storage). */
  nonceStore: ReplayStore;
  /** How long the nonce store keeps an entry; eviction never uses less. */
  nonceTtlMs: number;
  /** Tests only. */
  state?: InspectionState;
  now?: () => number;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  runtime?: VerifierRuntime;
}

interface Deps {
  now: () => number;
  fetch: typeof fetch;
}

const json = (c: Context, value: unknown, status = 200) =>
  c.json(value as object, status as 200);

/** An answer that is not a push result: only a 200 carries one. */
const errorBody = (code: string) => ({ error: { code } });

/** Answer before the deadline, whatever the work is doing. */
async function withDeadline<T>(
  ms: number,
  work: () => Promise<T>,
  onTimeout: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(onTimeout()), ms);
  });
  try {
    return await Promise.race([work(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** One request's hold on the byte budgets, released once whatever happens. */
class Holding {
  private unauthenticated = 0;
  private authenticated = 0;

  constructor(private readonly state: InspectionState) {}

  readCounted(held: number): void {
    this.unauthenticated = held;
  }

  /** Move the request's bytes to the authenticated budget. */
  promote(): boolean {
    const bytes = this.unauthenticated;
    this.state.releaseUnauthenticated(bytes);
    this.unauthenticated = 0;
    if (!this.state.reserveAuthenticated(bytes)) return false;
    this.authenticated = bytes;
    return true;
  }

  release(): void {
    this.state.releaseUnauthenticated(this.unauthenticated);
    this.state.releaseAuthenticated(this.authenticated);
    this.unauthenticated = 0;
    this.authenticated = 0;
  }
}

/**
 * Register the inspection route and the sandbox-context routes on `app`.
 * Each app gets its own state. On the Cloudflare Workers runtime the routes
 * answer 503 (the inspect route with a block) and say why: the request
 * budget is larger than one Durable Object can hold, so the service runs
 * on the Node Verifier only.
 */
export function registerRuntimeInspectionRoutes(
  app: Hono,
  options: RuntimeInspectionOptions,
): InspectionState {
  const state = options.state ?? new InspectionState();
  const runtime = options.runtime ?? detectRuntime();
  if (runtime === 'workers') {
    console.error(
      '[runtime-inspect] not served on the Cloudflare Workers runtime: run the inspection service on the Node Verifier',
    );
    const refuse = (c: Context) =>
      json(
        c,
        c.req.path === C.paths.inspect
          ? serviceBlock(REASON.serviceError)
          : errorBody('not_served_on_this_runtime'),
        503,
      );
    app.post(C.paths.inspect, refuse);
    app.put(routePath(C.paths.quarantinePush), refuse);
    app.put(routePath(C.paths.refusedHostsPush), refuse);
    app.get(routePath(C.paths.sandboxContextRead), refuse);
    app.put(routePath(C.paths.boxMapEvict), refuse);
    return state;
  }
  const deps: Deps = {
    now: options.now ?? Date.now,
    fetch: options.fetch ?? ((...args) => fetch(...args)),
  };
  const env = () => options.env ?? process.env;
  const evictTtl = Math.max(options.nonceTtlMs, 2 * 60_000);
  let lastEviction = 0;
  let lastConfigAlert = '';

  const keysOrProblem = () => {
    const read = readRuntimeKeys(env());
    if (!read.ok && read.problem !== lastConfigAlert) {
      lastConfigAlert = read.problem;
      alert('not_configured', { problem: read.problem });
    }
    return read;
  };

  /** Claim a signed request once (the runtime's nonce store). */
  const claim = async (digest: string, now: number): Promise<boolean> => {
    const fresh = await options.nonceStore.insertIfAbsent(
      `${REPLAY_KEY_PREFIX}${digest}`,
      now,
    );
    if (now - lastEviction > 60_000) {
      lastEviction = now;
      try {
        await options.nonceStore.evictExpired(now, evictTtl);
      } catch {
        // Eviction is housekeeping; a failure does not change this answer.
      }
    }
    return fresh;
  };

  /**
   * Check what can be checked unread, read the body (counted as it
   * arrives, stopped by `signal`), verify the one signer of `message`,
   * claim the request once, and move its bytes to the authenticated budget.
   * Returns the parsed JSON (null for no body, undefined for a body that is
   * not JSON), or the status to refuse with.
   */
  const authenticate = async (
    c: Context,
    message: ReadMessage,
    keys: RuntimeKeys,
    maxBytes: number,
    holding: Holding,
    signal: AbortSignal,
  ): Promise<{ raw: unknown } | { status: 401 | 413 | 503 }> => {
    const signer = C.messageSigners[message].signer as SignerKind;
    const names = C.principals[signer].headers;
    const early = preAuthProblem(
      {
        principalId: c.req.header(names.principalId),
        signature: c.req.header(names.signature),
      },
      deps.now(),
      C.signatureSchemes[signer as 'cluster' | 'worker'],
    );
    if (early) {
      console.warn(
        `[runtime-inspect] refused ${message} unread: ${safeToken(early)}`,
      );
      return { status: 401 };
    }
    const header = c.req.header('content-length');
    const declared = header === undefined ? maxBytes : Number(header);
    if (
      !Number.isSafeInteger(declared) ||
      declared < 0 ||
      declared > maxBytes
    ) {
      return { status: 413 };
    }
    let bytes: Buffer;
    try {
      const read = await readCounted(c.req.raw, declared, state, signal);
      holding.readCounted(read.held);
      bytes = read.bytes;
    } catch (error) {
      return { status: error instanceof ReadRefused ? error.status : 413 };
    }
    const now = deps.now();
    const signed = await verifySigned(c, message, keys, bytes, now);
    if (!signed.ok) {
      console.warn(
        `[runtime-inspect] refused ${message}: ${safeToken(signed.reason)}`,
      );
      return { status: 401 };
    }
    if (!(await claim(signed.digest, now))) {
      console.warn(`[runtime-inspect] refused ${message}: replay`);
      return { status: 401 };
    }
    if (!holding.promote()) return { status: 503 };
    if (bytes.length === 0) return { raw: null };
    try {
      return { raw: JSON.parse(bytes.toString('utf8')) };
    } catch {
      return { raw: undefined };
    }
  };

  // ── POST /v1/runtime/inspect ───────────────────────────────────────

  app.post(C.paths.inspect, async (c) => {
    /** A box lookup retry ends by this time, keeping the reserve after it. */
    const lookupBy =
      performance.now() +
      state.limits.deadlineMs -
      state.limits.boxLookupReserveMs;
    const unavailable = serviceBlock(REASON.serviceError);
    const config = keysOrProblem();
    if (!config.ok) return json(c, unavailable, 503);
    const keys = config.keys;
    const holding = new Holding(state);
    const reading = new AbortController();
    /**
     * Set when the deadline answer has gone out. From then on nothing the
     * late work finds is written: no audit row, no leg state, no request to
     * quarantine. What is recorded is the block that was sent.
     */
    let settled = false;
    const live = () => !settled;
    let authenticated = false;
    const known: {
      req?: InspectRequest;
      context?: SandboxContext;
      boxEpoch?: string;
      legKey?: string;
      scope?: ContentScope;
      direction?: 'inbound' | 'outbound';
    } = {};

    return withDeadline(
      state.limits.deadlineMs,
      async () => {
        try {
          const read = await authenticate(
            c,
            'c3.inspect-request',
            keys,
            state.limits.maxRequestBytes,
            holding,
            reading.signal,
          );
          if ('status' in read) return json(c, unavailable, read.status);
          authenticated = true;
          if (!live()) return json(c, unavailable);
          const verdict = await inspectLeg(read.raw);
          return json(c, verdict);
        } catch (error) {
          // The class only: an error's message can quote the content.
          console.error(
            `[runtime-inspect] internal error ${safeToken((error as Error)?.name ?? 'unknown')}`,
          );
          return json(c, unavailable);
        } finally {
          holding.release();
        }
      },
      () => {
        settled = true;
        reading.abort();
        holding.release();
        console.warn('[runtime-inspect] deadline passed; blocked');
        if (known.req && known.context && known.scope && known.direction) {
          if (known.legKey) state.dropLeg(known.legKey);
          recordLeg({
            req: known.req,
            context: known.context,
            boxEpoch: known.boxEpoch ?? '',
            scope: known.scope,
            direction: known.direction,
            content: '',
            contentParts: 0,
            checks: [],
            inspected: false,
            verdict: unavailable,
            refusal: 'deadline',
          });
        }
        // Before authentication the caller gets no verdict, only a refusal.
        return json(c, unavailable, authenticated ? 200 : 503);
      },
    );

    async function inspectLeg(raw: unknown): Promise<InspectVerdict> {
      const read: ReadResult<InspectRequest> =
        raw === undefined
          ? {
              ok: false,
              reason: 'invalid',
              unknownKeys: [],
              invalid: ['(json)'],
              forbidden: false,
            }
          : readInspectRequest(raw);
      if (!read.ok) {
        const keyList = read.unknownKeys.join(',') || '-';
        alert('inspection_refused', {
          rule: read.reason,
          keys: keyList,
          paths: read.invalid.slice(0, 8).join(',') || '-',
          forbidden: read.forbidden,
        });
        await recordRefusedRead(raw, keyList, read.forbidden);
        return serviceBlock(REASON.inspectionRefused);
      }
      const req = read.value;
      // POD IDENTITY CHECK: once legs carry a pod-bound identity, refuse here
      // (before any lookup) a leg whose identity's bound pod UID is not
      // `req.box.fastletPodUid`. A merely valid identity is not enough.
      const { scope, direction } = scopeForLeg(req.leg, req.traffic.hostClass);
      known.req = req;
      known.scope = scope;
      known.direction = direction;
      const resolved = await resolveBox(state, keys, req.box, lookupBy, deps);
      if (!live()) return unavailable;
      if (!resolved.ok) {
        console.warn(
          `[runtime-inspect] unknown box pod=${req.box.fastletPodUid} reason=${safeToken(resolved.reason)}`,
        );
        return serviceBlock(REASON.unknownSandbox);
      }
      const { context, boxEpoch } = resolved;
      known.context = context;
      known.boxEpoch = boxEpoch;
      const boxKey = boxKeyOf(req.box);
      const legKey = `${context.sandboxId}|${boxKey}|${req.flowId}|${req.leg}`;
      known.legKey = legKey;
      const record = (
        verdict: InspectVerdict,
        extra: Partial<LegRecord> = {},
      ): InspectVerdict => {
        if (!live()) return unavailable;
        if (verdict.verdict === 'block') state.dropLeg(legKey);
        recordLeg({
          req,
          context,
          boxEpoch,
          scope,
          direction,
          content: '',
          contentParts: 0,
          checks: [],
          inspected: false,
          verdict,
          ...extra,
        });
        return verdict;
      };

      // Sequencing: checked and recorded with no await in between.
      const sequence = state.advanceLeg(
        legKey,
        boxKey,
        req.part,
        req.traffic.body,
        deps.now(),
      );
      if (!sequence.ok) {
        alert('inspection_refused', { rule: sequence.rule, part: req.part });
        return record(serviceBlock(REASON.inspectionRefused), {
          refusal: sequence.rule,
        });
      }
      if (req.traffic.body?.mode === 'aborted') {
        // The sender gave up on the leg: it is closed. A closing part for a
        // leg not held here closes nothing and leaves no row.
        if (sequence.closedNothing) return allowNothingChecked();
        return record(allowNothingChecked(), { refusal: 'aborted_by_sender' });
      }
      const ruleProblem = legRuleProblem(req);
      if (ruleProblem) {
        alert('inspection_refused', { rule: ruleProblem, part: req.part });
        return record(serviceBlock(REASON.inspectionRefused), {
          refusal: ruleProblem,
        });
      }
      if (context.quarantine.quarantined) {
        return record(serviceBlock(REASON.quarantined, 'quarantine'));
      }
      if (isRefused(context, req.destination.host)) {
        return record(serviceBlock(REASON.hostRefused));
      }

      const cfg = await getAgentPolicies(context.agentId);
      if (!live()) return unavailable;
      if (!cfg) {
        return record(serviceBlock(REASON.serviceError), {
          refusal: 'policies_unavailable',
        });
      }
      if (cfg.organizationId !== context.orgId) {
        alert('organization_mismatch', { sandbox: context.sandboxId });
        return record(serviceBlock(REASON.serviceError), {
          refusal: 'organization_mismatch',
        });
      }
      if (cfg.agentStatus === 'quarantined') {
        return record(serviceBlock(REASON.quarantined, 'quarantine'));
      }

      // An opaque part's body is not here; only its request line can be.
      const { parts, refused } = legContent(req, scope);
      if (refused) {
        return record(serviceBlock(SERVER_TOOL_REFUSED), {
          refusal: 'request_field',
        });
      }
      if (parts.length === 0) {
        // Nothing to evaluate: an opaque part (recorded, not inspected), a
        // pre-check or bodiless part with nothing else to read, or a login
        // leg.
        return record(allowNothingChecked(cfg.version));
      }

      const bindings = selectInspectionBindings(
        context.agentId,
        cfg,
        scope,
        direction,
        'verified',
      );
      const correlationId = isValidCorrelationId(req.flowId)
        ? req.flowId
        : undefined;
      const evaluate = (content: ContentPart[], selected: typeof bindings) =>
        evaluateContent(
          context.agentId,
          cfg,
          {
            direction,
            content,
            ...(correlationId ? { context: { correlationId } } : {}),
          },
          selected,
        );
      const main = await evaluate(parts, bindings);
      if (!live()) return unavailable;
      const boundary = await evaluateBoundary(
        req.traffic.body,
        sequence.overlap,
        bindings,
        main.checks,
        evaluate,
      );
      if (!live()) return unavailable;
      const checks = boundary.checks;
      const verdict = boundary.straddled
        ? { ...buildVerdict(checks, bindings.length), ...versionOf(cfg) }
        : main.verdict;
      const out = toInspectVerdict(verdict);
      const content = parts.map((p) => p.value).join('\n');
      if (
        out.appliedPolicies === 0 &&
        out.verdict !== 'block' &&
        scope !== 'llm'
      ) {
        console.info(
          `[runtime-inspect] uninspected_leg scope=${scope} direction=${direction} agent=${context.agentId} parts=${parts.length} chars=${content.length}`,
        );
      }
      const body = req.traffic.body;
      const supersededLater =
        body?.mode === 'prefix' && !body.final && out.verdict !== 'block';
      if (out.verdict === 'block') state.dropLeg(legKey);
      if (!supersededLater) {
        recordLeg({
          req,
          context,
          boxEpoch,
          scope,
          direction,
          content,
          contentParts: parts.length,
          checks,
          inspected: out.appliedPolicies > 0 && body?.mode !== 'opaque',
          overlapChars: boundary.overlapChars,
          verdict: out,
        });
      }
      if (shouldQuarantineFromChecks(checks)) {
        // The control plane quarantines the agent and then pushes the
        // quarantine back; this service never writes the fact itself.
        void handleQuarantine(
          context.agentId,
          buildQuarantineReason(checks) ||
            'Egress inspection triggered quarantine',
        ).catch(() => {});
      }
      return out;
    }

    /**
     * Put a refused read on the audit trail of the agent its box names, when
     * the box itself is readable: the key names only, never the values, and
     * no content.
     */
    async function recordRefusedRead(
      raw: unknown,
      keyList: string,
      forbidden: boolean,
    ): Promise<void> {
      const top =
        typeof raw === 'object' && raw !== null
          ? (raw as Record<string, unknown>)
          : {};
      const r = new Reader(true);
      const box = readBox(r, top.box, 'box');
      if (!box || r.unknownKeys.length > 0) return;
      const resolved = await resolveBox(state, keys, box, lookupBy, deps);
      if (!live() || !resolved.ok) return;
      const { context } = resolved;
      reportBilateralEvent(
        makeCommitment(context.agentId, ''),
        'block',
        [],
        top.leg === 'response' ? 'inbound' : 'outbound',
        context.agentId,
        RUNTIME_INSPECT_EVENT_TYPE,
        {
          legSource: RUNTIME_INSPECTION_LEG_SOURCE,
          inspected: false,
          verdict: 'block',
          reasonCode: REASON.inspectionRefused,
          refusal: 'strict_read',
          refusedKeys: safeToken(keyList, 256),
          forbiddenKey: forbidden,
          organizationId: context.orgId,
          sandboxId: context.sandboxId,
          box: { ...box, epoch: resolved.boxEpoch },
        },
      );
    }
  });

  // ── The control plane's pushes and read-back ───────────────────────

  const sandboxIdParam = (c: Context): string | null => {
    const id = c.req.param('sandboxId') ?? '';
    return id.length <= 128 && RE.sandboxId.test(id) ? id : null;
  };

  /**
   * Run a control-plane route under the same deadline and byte budgets as a
   * leg. Any failure, including the nonce store's, is a defined refusal.
   */
  /**
   * `run` gets `live()`, false once the deadline answer has gone out. It
   * applies a change only after its last await and only while live, in the
   * same synchronous step as its answer, so a route answered 503 at the
   * deadline never applies its push afterwards.
   */
  const controlRoute = (
    c: Context,
    run: (
      holding: Holding,
      signal: AbortSignal,
      live: () => boolean,
    ) => Promise<Response>,
  ): Promise<Response> => {
    const holding = new Holding(state);
    const reading = new AbortController();
    let settled = false;
    return withDeadline(
      state.limits.deadlineMs,
      async () => {
        try {
          return await run(holding, reading.signal, () => !settled);
        } catch (error) {
          console.error(
            `[runtime-inspect] internal error ${safeToken((error as Error)?.name ?? 'unknown')}`,
          );
          return json(c, errorBody('internal_error'), 503);
        } finally {
          holding.release();
        }
      },
      () => {
        settled = true;
        reading.abort();
        holding.release();
        return json(c, errorBody('deadline'), 503);
      },
    );
  };

  const pushRoute = (
    path: string,
    message: 'c3.quarantine-push' | 'c3.refused-hosts-push',
  ) => {
    app.put(routePath(path), (c) =>
      controlRoute(c, async (holding, signal, live) => {
        const config = keysOrProblem();
        if (!config.ok) return json(c, errorBody('not_configured'), 503);
        const sandboxId = sandboxIdParam(c);
        if (!sandboxId) return json(c, errorBody('bad_sandbox_id'), 400);
        // 256 hosts of up to 255 characters, as JSON.
        const read = await authenticate(
          c,
          message,
          config.keys,
          128 * 1024,
          holding,
          signal,
        );
        if ('status' in read) {
          return json(c, errorBody('refused'), read.status);
        }
        if (!live()) return json(c, errorBody('deadline'), 503);
        const now = deps.now();
        if (message === 'c3.quarantine-push') {
          const push = readQuarantinePush(read.raw);
          if (!push.ok || push.value.sandboxId !== sandboxId) {
            alert('push_refused', {
              message,
              rule: push.ok ? 'sandbox_mismatch' : push.reason,
            });
            return json(c, errorBody('push_refused'), 400);
          }
          const result = state.applyFact(
            sandboxId,
            'quarantine',
            {
              quarantined: push.value.quarantined,
              revision: push.value.revision,
            },
            now,
          );
          return json(c, { v: 1, ...result });
        }
        const push = readRefusedHostsPush(read.raw);
        if (!push.ok || push.value.sandboxId !== sandboxId) {
          alert('push_refused', {
            message,
            rule: push.ok ? 'sandbox_mismatch' : push.reason,
          });
          return json(c, errorBody('push_refused'), 400);
        }
        const result = state.applyFact(
          sandboxId,
          'refusedHosts',
          { hosts: push.value.hosts, revision: push.value.revision },
          now,
        );
        return json(c, { v: 1, ...result });
      }),
    );
  };
  pushRoute(C.paths.quarantinePush, 'c3.quarantine-push');
  pushRoute(C.paths.refusedHostsPush, 'c3.refused-hosts-push');

  app.get(routePath(C.paths.sandboxContextRead), (c) =>
    controlRoute(c, async (holding, signal, live) => {
      const config = keysOrProblem();
      if (!config.ok) return json(c, errorBody('not_configured'), 503);
      const sandboxId = sandboxIdParam(c);
      if (!sandboxId) return json(c, errorBody('bad_sandbox_id'), 400);
      const read = await authenticate(
        c,
        'c3.sandbox-context-read-request',
        config.keys,
        0,
        holding,
        signal,
      );
      if ('status' in read) return json(c, errorBody('refused'), read.status);
      const now = deps.now();
      const context = state.freshContext(sandboxId, now);
      const held = state.heldContext(sandboxId);
      if (!context || !held) {
        return json(c, sandboxContextRead(sandboxId, null));
      }
      return json(c, sandboxContextRead(sandboxId, held));
    }),
  );

  app.put(routePath(C.paths.boxMapEvict), (c) =>
    controlRoute(c, async (holding, signal, live) => {
      const config = keysOrProblem();
      if (!config.ok) return json(c, errorBody('not_configured'), 503);
      const uid = c.req.param('fastletPodUid') ?? '';
      if (!RE.kubernetesUid.test(uid)) {
        return json(c, errorBody('bad_pod_uid'), 400);
      }
      const read = await authenticate(
        c,
        'c3.box-map-evict-push',
        config.keys,
        16 * 1024,
        holding,
        signal,
      );
      if ('status' in read) return json(c, errorBody('refused'), read.status);
      if (!live()) return json(c, errorBody('deadline'), 503);
      // Forgetting a mapping only fails closed, so a signed eviction is
      // applied even when its body is refused.
      state.evictPod(uid);
      const push = readBoxMapEvictPush(read.raw);
      if (!push.ok || push.value.fastletPodUid !== uid) {
        if (push.ok) state.evictPod(push.value.fastletPodUid);
        alert('push_refused', {
          message: 'c3.box-map-evict-push',
          rule: push.ok ? 'pod_mismatch' : push.reason,
        });
        return json(c, errorBody('push_refused'), 400);
      }
      return json(c, { v: 1, applied: true, heldRevision: 1 });
    }),
  );

  return state;
}

/** A contract path as a route pattern (`{name}` becomes `:name`). */
function routePath(path: string): string {
  return path.replace(/\{([A-Za-z]+)\}/g, ':$1');
}

/** The read-back answer: what is held for a sandbox, or that nothing is. */
export function sandboxContextRead(
  sandboxId: string,
  held: { context: SandboxContext; loadedAt: number } | null,
) {
  return held
    ? {
        v: 1 as const,
        sandboxId,
        loaded: true as const,
        context: held.context,
        loadedAt: new Date(held.loadedAt).toISOString(),
      }
    : { v: 1 as const, sandboxId, loaded: false as const };
}
