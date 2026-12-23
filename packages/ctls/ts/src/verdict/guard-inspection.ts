// SPDX-License-Identifier: Apache-2.0

/**
 * Guard inspection, protocol `guard-inspection/1`: how the management Worker
 * asks a Verifier to judge the exact bytes remote MCP Guard sends to a server
 * or delivers to a host, and a server's changed descriptors, and what the
 * Verifier's signed verdict must name.
 *
 * It travels on the pilot's endpoint (`HOSTED_GUARD_POLICY_PATH`) under the
 * pilot's management token, which binds the Verifier id, the nonce and the
 * SHA-256 of the whole body. The body is framed so the judged bytes travel
 * unchanged:
 *
 *   <envelope JSON, one line> LF <part 1 bytes><part 2 bytes>...
 *
 * The envelope lists every part's length and SHA-256. A pilot request is one
 * JSON document with no `protocol` field, so a Verifier tells them apart by
 * the first line. A Verifier that predates this protocol can't parse the body
 * and refuses it, which a Worker reads as no verdict.
 *
 * The signed verdict echoes every bound field; the Worker compares each one
 * with what it asked and refuses any difference.
 */

import { sha256Hex } from '../crypto/signed-envelope';

export const GUARD_INSPECTION_PROTOCOL = 'guard-inspection/1';
/** Every protocol a Verifier of this build answers. */
export const GUARD_INSPECTION_PROTOCOLS: readonly string[] = [
  GUARD_INSPECTION_PROTOCOL,
];
/**
 * A scanner revision names the Verifier's descriptor scanner and text
 * extraction: `gs-` and a generation. The Verifier is its only source
 * (`packages/verifier/src/proxy/guard-descriptor-scanner.ts`): it names it in
 * every verdict and answers a `revision` request with it. A Worker never
 * carries its own, so a Worker and a Verifier of different builds always
 * agree on it. Deploy Verifiers before Workers: a Worker reads a Verifier
 * that can't answer a `revision` request as having no revision, and checks
 * that need one fail until it can.
 */
export const GUARD_SCANNER_REVISION_PATTERN = /^gs-[1-9][0-9]{0,8}$/;
/** How long a Worker may keep a Verifier's `revision` answer. */
export const GUARD_INSPECTION_REVISION_TTL_MS = 60_000;

/** One message Guard sends or delivers, as Guard's runtime bounds it. */
export const GUARD_INSPECTION_MAX_MESSAGE_BYTES = 512 * 1024;
/**
 * A candidate: the server descriptor and every item, all parts together.
 * Sized for the largest vendor listing measured, Sentry's default session
 * at about 344 KiB, with room for vendors to grow. A full one of the
 * slowest text measured, under every content policy in the catalog, costs
 * the Verifier about 3 s of CPU per form; the Worker judges the native
 * form before the combined one, never both at once, so one candidate stays
 * well inside the 20 s deadline (tests/unit/guard-inspection/cost.test.ts
 * holds each of 15 hostile texts at the cap under 5 s). Past it the Worker
 * holds the change as `descriptors_too_large` without asking.
 */
export const GUARD_INSPECTION_MAX_CANDIDATE_BYTES = 512 * 1024;
/**
 * The most a combined form can add to the listing it shows. Each tool and
 * prompt name becomes a combined name of at most 64 characters, each URI
 * gains its handle (at most 20 characters) and one separator, and the
 * server part becomes the instructions block: at most 4,000 UTF-16 units,
 * plus a header and a cut note, each unit at most 3 bytes in its JSON.
 * Under guard-protocol's listing limit of 400 items a kind, that is at most
 * 800 * 64 + 800 * 21 + about 12.6 KiB, some 79 KiB.
 * tests/unit/guard-inspection/request-limits.test.ts works it out from
 * guard-protocol's constants and fails if they outgrow this.
 */
export const GUARD_INSPECTION_COMBINED_FORM_GROWTH_BYTES = 88 * 1024;
/**
 * A combined form: the cap on the listing it shows plus the most the
 * builder adds, so a listing that fits the cap always fits as a combined
 * form too. The Verifier judges a candidate of either form up to this.
 */
export const GUARD_INSPECTION_MAX_COMBINED_FORM_BYTES =
  GUARD_INSPECTION_MAX_CANDIDATE_BYTES +
  GUARD_INSPECTION_COMBINED_FORM_GROWTH_BYTES;
export const GUARD_INSPECTION_MAX_PARTS = 2048;
export const GUARD_INSPECTION_MAX_ENVELOPE_BYTES = 1024 * 1024;
/** The larger body of either kind, its envelope, and the newline. */
export const GUARD_INSPECTION_MAX_REQUEST_BYTES =
  Math.max(
    GUARD_INSPECTION_MAX_COMBINED_FORM_BYTES,
    GUARD_INSPECTION_MAX_MESSAGE_BYTES,
  ) +
  GUARD_INSPECTION_MAX_ENVELOPE_BYTES +
  1;
export const GUARD_INSPECTION_MAX_RESPONSE_BYTES = 64 * 1024;
/** Findings a candidate verdict lists; the decision still covers every part. */
export const GUARD_INSPECTION_MAX_FINDINGS = 64;
export const GUARD_INSPECTION_MESSAGE_TTL_MS = 60_000;
export const GUARD_INSPECTION_CANDIDATE_TTL_MS = 120_000;
/** How far a verdict's `issuedAt` may sit ahead of the Worker's clock. */
export const GUARD_INSPECTION_MAX_SKEW_MS = 60_000;

/**
 * What a publication key's facts may be, the one rule for every layer that
 * makes, stores or sends a key. Identifiers (organization, agent,
 * principal, upstream account) are a letter or digit and then up to 127 of
 * `[A-Za-z0-9_.:@-]`: Identity's UUIDs and issued client IDs, Protocol's
 * `acct_` account references. Scopes are RFC 6749 scope tokens (printable
 * ASCII except `"` and `\`: %x21 / %x23-5B / %x5D-7E), at most 256
 * characters each and 64 to a key, as Accounts takes them from a
 * provider's grant.
 */
export const GUARD_PUBLICATION_KEY_LIMITS = {
  maxIdLength: 128,
  maxScopes: 64,
  maxScopeLength: 256,
} as const;

/** Which fact of a publication key the wire can't carry. */
export type GuardPublicationKeyProblem =
  | 'organization_id'
  | 'agent_id'
  | 'principal'
  | 'upstream_account_id'
  | 'destination'
  | 'scopes';

export type GuardItemKind =
  | 'tool'
  | 'prompt'
  | 'resource'
  | 'resourceTemplate'
  | 'skill';
export type GuardPrincipalKind = 'user' | 'service';
export type GuardInspectionDirection = 'outbound' | 'inbound';
export type GuardInspectionDecision = 'allow' | 'flag' | 'block';

export interface GuardInspectionPrincipal {
  kind: GuardPrincipalKind;
  id: string;
}

/** The authenticated caller, as Identity resolved it. */
export interface GuardInspectionCaller {
  organizationId: string;
  agentId: string;
  principal: GuardInspectionPrincipal;
  bindingId: string;
  bindingRevision: number;
  clientId: string;
  resource: string;
}

export interface GuardInspectionOperation {
  direction: GuardInspectionDirection;
  method: string;
  item: { kind: GuardItemKind; key: string };
}

/** The server and the account Guard uses there. Null: not known to the caller. */
export interface GuardInspectionUpstream {
  destination: string;
  accountId: string | null;
  scopes: string[] | null;
}

export interface GuardInspectionPublication {
  id: string;
  stateRevision: string;
}

export interface GuardInspectionPart {
  role: 'message' | 'server' | 'item';
  length: number;
  /** Lowercase hex SHA-256 of the part's bytes. */
  digest: string;
  /** Items only. */
  kind?: GuardItemKind;
  key?: string;
}

export interface GuardInspectionMessageEnvelope {
  protocol: string;
  kind: 'message';
  correlationId: string;
  caller: GuardInspectionCaller;
  operation: GuardInspectionOperation;
  upstream: GuardInspectionUpstream;
  protocolRevision: string | null;
  publication: GuardInspectionPublication | null;
  parts: [GuardInspectionPart];
}

export interface GuardInspectionKey {
  organizationId: string;
  agentId: string;
  principal: GuardInspectionPrincipal;
  upstreamAccountId: string;
  destination: string;
  scopes: string[];
  protocolRevision: string;
}

export interface GuardInspectionCandidateEnvelope {
  protocol: string;
  kind: 'candidate';
  correlationId: string;
  key: GuardInspectionKey;
  candidate: { id: string; digest: string };
  /** The server descriptor first, then every item. */
  parts: GuardInspectionPart[];
}

/**
 * Which scanner revision the Verifier runs. No parts: nothing is judged and
 * nothing is charged. A Verifier that predates it refuses it as an invalid
 * request, which the Worker reads as no answer.
 */
export interface GuardInspectionRevisionEnvelope {
  protocol: string;
  kind: 'revision';
  correlationId: string;
  parts: [];
}

export type GuardInspectionEnvelope =
  | GuardInspectionMessageEnvelope
  | GuardInspectionCandidateEnvelope
  | GuardInspectionRevisionEnvelope;

/** The signed answer to a `revision` request. */
export interface GuardInspectionRevision {
  protocol: string;
  kind: 'revision';
  requestHash: string;
  correlationId: string;
  scannerRevision: string;
  issuedAt: number;
  expiresAt: number;
}

interface VerdictCommon {
  protocol: string;
  /** SHA-256 of the whole request body. */
  requestHash: string;
  correlationId: string;
  /** SHA-256 over the ordered part digests, `partsDigest`. */
  partsDigest: string;
  decision: GuardInspectionDecision;
  rule?: string;
  policyRevision: string;
  scannerRevision: string;
  /** Epoch milliseconds, the Verifier's clock. */
  issuedAt: number;
  expiresAt: number;
}

export interface GuardInspectionMessageVerdict extends VerdictCommon {
  kind: 'message';
  /** SHA-256 of the one part: the exact bytes judged. */
  digest: string;
  caller: GuardInspectionCaller;
  operation: GuardInspectionOperation;
  upstream: GuardInspectionUpstream;
  protocolRevision: string | null;
  publication: GuardInspectionPublication | null;
}

export interface GuardInspectionFinding {
  /** Index into the request's parts. */
  part: number;
  decision: 'flag' | 'block';
  rule: string;
}

export interface GuardInspectionCandidateVerdict extends VerdictCommon {
  kind: 'candidate';
  key: GuardInspectionKey;
  candidate: { id: string; digest: string };
  findings: GuardInspectionFinding[];
  findingsTruncated?: true;
}

export type GuardInspectionVerdict =
  | GuardInspectionMessageVerdict
  | GuardInspectionCandidateVerdict;

export type GuardInspectionRefusalCode =
  | 'invalid_request'
  | 'unsupported_protocol'
  | 'payload_invalid'
  | 'policy_unavailable'
  /**
   * The Verifier spent its time budget on the content, or the requester
   * stopped waiting. The content's cost: Guard waits longer before asking
   * about the same publication again.
   */
  | 'evaluation_unavailable'
  /**
   * Judging couldn't run: a policy engine failed or is missing, or the
   * Verifier failed. Not the content's cost; asking again can succeed.
   */
  | 'evaluation_failed'
  /**
   * A candidate the Verifier didn't start: its organization, or the
   * Verifier as a whole, already has as many candidate judgements running
   * as it admits. Nothing was judged; asking again can succeed.
   */
  | 'evaluation_busy';

/** A signed answer without a verdict. */
export interface GuardInspectionRefusal {
  protocol: string;
  requestHash: string;
  error: GuardInspectionRefusalCode;
  supported?: string[];
}

// ------------------------------------------------------------- patterns

const IDENTIFIER = new RegExp(
  `^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,${GUARD_PUBLICATION_KEY_LIMITS.maxIdLength - 1}}$`,
);
const RULE = /^[A-Za-z0-9_.:-]{1,128}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const METHOD = /^[A-Za-z0-9_/.-]{1,64}$/;
const REVISION = /^\d{4}-\d{2}-\d{2}$/;
/** An RFC 6749 scope token: %x21 / %x23-5B / %x5D-7E. */
const SCOPE = new RegExp(
  `^[\\x21\\x23-\\x5b\\x5d-\\x7e]{1,${GUARD_PUBLICATION_KEY_LIMITS.maxScopeLength}}$`,
);
const VERSION_TEXT = /^[A-Za-z0-9_.:-]{1,128}$/;
const MAX_URL = 2048;
const MAX_KEY = 4096;
const ITEM_KINDS: ReadonlySet<string> = new Set([
  'tool',
  'prompt',
  'resource',
  'resourceTemplate',
  'skill',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactly(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(value);
  for (const key of required) if (!(key in value)) return false;
  return keys.every((key) => required.includes(key) || optional.includes(key));
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER.test(value);
}

/** A rule a verdict may name: a policy id or a scanner rule code. */
export function isGuardInspectionRule(value: unknown): value is string {
  return typeof value === 'string' && RULE.test(value);
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_URL) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.href === value
    );
  } catch {
    return false;
  }
}

/**
 * A client ID Identity can register: one it issued (`sgg_client_` and
 * base64url, within IDENTIFIER), or a client metadata document URL by
 * Identity's own rule (`isClientMetadataDocumentUrl`): https, canonical, a
 * path other than `/`, no query, fragment, credentials or dot segments, at
 * most 2048 characters. Codex, for one, signs in as
 * `https://chatgpt.com/oauth/codex/client.json`. A test ties the two rules.
 */
function isClientId(value: unknown): value is string {
  if (isId(value)) return true;
  if (typeof value !== 'string' || value.length > MAX_URL) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.href === value &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    !value.includes('#') &&
    !value.includes('?') &&
    url.pathname !== '/'
  );
}

/** The hosts Identity and Protocol take for a plain-http Guard origin. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  '127.0.0.1',
  'localhost',
  '[::1]',
]);

/**
 * A link URL: https, or plain http for local runs on a loopback host
 * written as Protocol writes a Guard origin (lowercase, no default port,
 * no other spelling of the address). A test ties this to Protocol's rule.
 */
function isResource(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_URL) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          LOOPBACK_HOSTS.has(url.hostname) &&
          value.startsWith(`http://${url.host}/`))) &&
      !url.username &&
      !url.password &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function isItemKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_KEY &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function isPrincipal(value: unknown): value is GuardInspectionPrincipal {
  return (
    isRecord(value) &&
    hasExactly(value, ['kind', 'id']) &&
    (value.kind === 'user' || value.kind === 'service') &&
    isId(value.id)
  );
}

function isScopes(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= GUARD_PUBLICATION_KEY_LIMITS.maxScopes &&
    value.every(
      (scope, index) =>
        typeof scope === 'string' &&
        SCOPE.test(scope) &&
        // Sorted and deduplicated, so equal sets compare equal.
        (index === 0 || (value[index - 1] as string) < scope),
    )
  );
}

function isCaller(value: unknown): value is GuardInspectionCaller {
  return (
    isRecord(value) &&
    hasExactly(value, [
      'organizationId',
      'agentId',
      'principal',
      'bindingId',
      'bindingRevision',
      'clientId',
      'resource',
    ]) &&
    isId(value.organizationId) &&
    isId(value.agentId) &&
    isPrincipal(value.principal) &&
    isId(value.bindingId) &&
    Number.isSafeInteger(value.bindingRevision) &&
    (value.bindingRevision as number) >= 0 &&
    isClientId(value.clientId) &&
    isResource(value.resource)
  );
}

function isOperation(value: unknown): value is GuardInspectionOperation {
  return (
    isRecord(value) &&
    hasExactly(value, ['direction', 'method', 'item']) &&
    (value.direction === 'outbound' || value.direction === 'inbound') &&
    typeof value.method === 'string' &&
    METHOD.test(value.method) &&
    isRecord(value.item) &&
    hasExactly(value.item, ['kind', 'key']) &&
    typeof value.item.kind === 'string' &&
    ITEM_KINDS.has(value.item.kind) &&
    isItemKey(value.item.key)
  );
}

function isUpstream(value: unknown): value is GuardInspectionUpstream {
  return (
    isRecord(value) &&
    hasExactly(value, ['destination', 'accountId', 'scopes']) &&
    isHttpsUrl(value.destination) &&
    (value.accountId === null || isId(value.accountId)) &&
    (value.scopes === null || isScopes(value.scopes))
  );
}

function isPublication(value: unknown): value is GuardInspectionPublication {
  return (
    isRecord(value) &&
    hasExactly(value, ['id', 'stateRevision']) &&
    isId(value.id) &&
    typeof value.stateRevision === 'string' &&
    VERSION_TEXT.test(value.stateRevision)
  );
}

/**
 * The first fact of a publication key the inspection wire can't carry, or
 * null when it can carry them all. Scopes are taken as a set: duplicates
 * and order don't matter. Where a key is made or stored, refuse it with
 * this rather than let every inspection for it fail.
 */
export function guardPublicationKeyProblem(key: {
  organizationId: string;
  agentId: string;
  principal: { kind: string; id: string };
  upstreamAccountId: string;
  destination: string;
  scopes: readonly string[];
}): GuardPublicationKeyProblem | null {
  if (!isId(key.organizationId)) return 'organization_id';
  if (!isId(key.agentId)) return 'agent_id';
  if (!isPrincipal(key.principal)) return 'principal';
  if (!isId(key.upstreamAccountId)) return 'upstream_account_id';
  if (!isHttpsUrl(key.destination)) return 'destination';
  if (!isScopes([...new Set(key.scopes)].sort())) return 'scopes';
  return null;
}

function isKey(value: unknown): value is GuardInspectionKey {
  return (
    isRecord(value) &&
    hasExactly(value, [
      'organizationId',
      'agentId',
      'principal',
      'upstreamAccountId',
      'destination',
      'scopes',
      'protocolRevision',
    ]) &&
    isId(value.organizationId) &&
    isId(value.agentId) &&
    isPrincipal(value.principal) &&
    isId(value.upstreamAccountId) &&
    isHttpsUrl(value.destination) &&
    isScopes(value.scopes) &&
    typeof value.protocolRevision === 'string' &&
    REVISION.test(value.protocolRevision)
  );
}

function isPart(value: unknown, role: GuardInspectionPart['role']): boolean {
  if (!isRecord(value) || value.role !== role) return false;
  const common =
    Number.isSafeInteger(value.length) &&
    (value.length as number) >= 0 &&
    typeof value.digest === 'string' &&
    DIGEST.test(value.digest);
  if (role !== 'item') {
    return common && hasExactly(value, ['role', 'length', 'digest']);
  }
  return (
    common &&
    hasExactly(value, ['role', 'length', 'digest', 'kind', 'key']) &&
    typeof value.kind === 'string' &&
    ITEM_KINDS.has(value.kind) &&
    isItemKey(value.key)
  );
}

function isCandidate(value: unknown): value is { id: string; digest: string } {
  return (
    isRecord(value) &&
    hasExactly(value, ['id', 'digest']) &&
    isId(value.id) &&
    typeof value.digest === 'string' &&
    DIGEST.test(value.digest)
  );
}

/** A request envelope of any protocol version: read `protocol` first. */
export function guardInspectionProtocolOf(value: unknown): string | null {
  return isRecord(value) && typeof value.protocol === 'string'
    ? value.protocol
    : null;
}

export function isGuardInspectionEnvelope(
  value: unknown,
): value is GuardInspectionEnvelope {
  if (
    !isRecord(value) ||
    value.protocol !== GUARD_INSPECTION_PROTOCOL ||
    typeof value.correlationId !== 'string' ||
    !RULE.test(value.correlationId) ||
    !Array.isArray(value.parts)
  ) {
    return false;
  }
  if (value.kind === 'message') {
    return (
      hasExactly(value, [
        'protocol',
        'kind',
        'correlationId',
        'caller',
        'operation',
        'upstream',
        'protocolRevision',
        'publication',
        'parts',
      ]) &&
      isCaller(value.caller) &&
      isOperation(value.operation) &&
      isUpstream(value.upstream) &&
      (value.protocolRevision === null ||
        (typeof value.protocolRevision === 'string' &&
          REVISION.test(value.protocolRevision))) &&
      (value.publication === null || isPublication(value.publication)) &&
      value.parts.length === 1 &&
      isPart(value.parts[0], 'message')
    );
  }
  if (value.kind === 'candidate') {
    return (
      hasExactly(value, [
        'protocol',
        'kind',
        'correlationId',
        'key',
        'candidate',
        'parts',
      ]) &&
      isKey(value.key) &&
      isCandidate(value.candidate) &&
      value.parts.length >= 1 &&
      value.parts.length <= GUARD_INSPECTION_MAX_PARTS &&
      isPart(value.parts[0], 'server') &&
      value.parts.slice(1).every((part) => isPart(part, 'item'))
    );
  }
  if (value.kind === 'revision') {
    return (
      hasExactly(value, ['protocol', 'kind', 'correlationId', 'parts']) &&
      value.parts.length === 0
    );
  }
  return false;
}

/** The shape of a signed `revision` answer; the Worker checks the rest. */
export function isGuardInspectionRevision(
  value: unknown,
): value is GuardInspectionRevision {
  return (
    isRecord(value) &&
    hasExactly(value, [
      'protocol',
      'kind',
      'requestHash',
      'correlationId',
      'scannerRevision',
      'issuedAt',
      'expiresAt',
    ]) &&
    typeof value.protocol === 'string' &&
    value.kind === 'revision' &&
    typeof value.requestHash === 'string' &&
    DIGEST.test(value.requestHash) &&
    typeof value.correlationId === 'string' &&
    RULE.test(value.correlationId) &&
    typeof value.scannerRevision === 'string' &&
    GUARD_SCANNER_REVISION_PATTERN.test(value.scannerRevision) &&
    Number.isSafeInteger(value.issuedAt) &&
    Number.isSafeInteger(value.expiresAt)
  );
}

function isFinding(value: unknown, parts?: number): boolean {
  return (
    isRecord(value) &&
    hasExactly(value, ['part', 'decision', 'rule']) &&
    Number.isSafeInteger(value.part) &&
    (value.part as number) >= 0 &&
    (parts === undefined || (value.part as number) < parts) &&
    (value.decision === 'flag' || value.decision === 'block') &&
    isGuardInspectionRule(value.rule)
  );
}

const VERDICT_COMMON = [
  'protocol',
  'requestHash',
  'correlationId',
  'partsDigest',
  'decision',
  'policyRevision',
  'scannerRevision',
  'issuedAt',
  'expiresAt',
  'kind',
] as const;

/**
 * The shape of a signed verdict. It says nothing about whether the verdict
 * is for this request: the Worker compares every bound field itself.
 */
export function isGuardInspectionVerdict(
  value: unknown,
): value is GuardInspectionVerdict {
  if (
    !isRecord(value) ||
    typeof value.protocol !== 'string' ||
    typeof value.requestHash !== 'string' ||
    !DIGEST.test(value.requestHash) ||
    typeof value.correlationId !== 'string' ||
    !RULE.test(value.correlationId) ||
    typeof value.partsDigest !== 'string' ||
    !DIGEST.test(value.partsDigest) ||
    (value.decision !== 'allow' &&
      value.decision !== 'flag' &&
      value.decision !== 'block') ||
    ('rule' in value && !isGuardInspectionRule(value.rule)) ||
    typeof value.policyRevision !== 'string' ||
    !VERSION_TEXT.test(value.policyRevision) ||
    typeof value.scannerRevision !== 'string' ||
    !VERSION_TEXT.test(value.scannerRevision) ||
    !Number.isSafeInteger(value.issuedAt) ||
    !Number.isSafeInteger(value.expiresAt)
  ) {
    return false;
  }
  if (value.kind === 'message') {
    return (
      hasExactly(
        value,
        [
          ...VERDICT_COMMON,
          'digest',
          'caller',
          'operation',
          'upstream',
          'protocolRevision',
          'publication',
        ],
        ['rule'],
      ) &&
      typeof value.digest === 'string' &&
      DIGEST.test(value.digest) &&
      isCaller(value.caller) &&
      isOperation(value.operation) &&
      isUpstream(value.upstream) &&
      (value.protocolRevision === null ||
        (typeof value.protocolRevision === 'string' &&
          REVISION.test(value.protocolRevision))) &&
      (value.publication === null || isPublication(value.publication))
    );
  }
  if (value.kind === 'candidate') {
    return (
      hasExactly(
        value,
        [...VERDICT_COMMON, 'key', 'candidate', 'findings'],
        ['rule', 'findingsTruncated'],
      ) &&
      isKey(value.key) &&
      isCandidate(value.candidate) &&
      Array.isArray(value.findings) &&
      value.findings.length <= GUARD_INSPECTION_MAX_FINDINGS &&
      value.findings.every((finding) => isFinding(finding)) &&
      (!('findingsTruncated' in value) || value.findingsTruncated === true)
    );
  }
  return false;
}

export function isGuardInspectionRefusal(
  value: unknown,
): value is GuardInspectionRefusal {
  return (
    isRecord(value) &&
    hasExactly(value, ['protocol', 'requestHash', 'error'], ['supported']) &&
    typeof value.protocol === 'string' &&
    typeof value.requestHash === 'string' &&
    DIGEST.test(value.requestHash) &&
    (value.error === 'invalid_request' ||
      value.error === 'unsupported_protocol' ||
      value.error === 'payload_invalid' ||
      value.error === 'policy_unavailable' ||
      value.error === 'evaluation_unavailable' ||
      value.error === 'evaluation_failed' ||
      value.error === 'evaluation_busy') &&
    (!('supported' in value) ||
      (Array.isArray(value.supported) &&
        value.supported.every((entry) => typeof entry === 'string')))
  );
}

// ---------------------------------------------------------------- framing

/** SHA-256 over the ordered part digests: what a verdict's `partsDigest` names. */
export function guardInspectionPartsDigest(digests: readonly string[]): string {
  return sha256Hex(digests.join('\n'));
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.byteLength;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Frame an envelope and its parts. The envelope's part list must already describe them. */
export function encodeGuardInspectionBody(
  envelope: GuardInspectionEnvelope,
  parts: readonly Uint8Array[],
): Uint8Array {
  const line = new TextEncoder().encode(JSON.stringify(envelope));
  return concat([line, new Uint8Array([0x0a]), ...parts]);
}

export type DecodedGuardInspectionBody =
  | { ok: true; envelope: unknown; parts: Uint8Array[] }
  | { ok: false; reason: 'not_framed' | 'invalid_envelope' | 'parts' };

/**
 * Split a body into its envelope and parts. `not_framed` means no envelope
 * line with a `protocol`: a pilot request, or something else.
 */
export function decodeGuardInspectionBody(
  body: Uint8Array,
): DecodedGuardInspectionBody {
  const newline = body.indexOf(0x0a);
  if (newline < 0 || newline > GUARD_INSPECTION_MAX_ENVELOPE_BYTES) {
    return { ok: false, reason: 'not_framed' };
  }
  let envelope: unknown;
  try {
    envelope = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        body.subarray(0, newline),
      ),
    );
  } catch {
    return { ok: false, reason: 'not_framed' };
  }
  if (guardInspectionProtocolOf(envelope) === null) {
    return { ok: false, reason: 'not_framed' };
  }
  if (!isRecord(envelope) || !Array.isArray(envelope.parts)) {
    return { ok: false, reason: 'invalid_envelope' };
  }
  const parts: Uint8Array[] = [];
  let offset = newline + 1;
  for (const part of envelope.parts) {
    if (!isRecord(part) || !Number.isSafeInteger(part.length)) {
      return { ok: false, reason: 'invalid_envelope' };
    }
    const length = part.length as number;
    if (length < 0 || offset + length > body.byteLength) {
      return { ok: false, reason: 'parts' };
    }
    parts.push(body.subarray(offset, offset + length));
    offset += length;
  }
  if (offset !== body.byteLength) return { ok: false, reason: 'parts' };
  return { ok: true, envelope, parts };
}

// --------------------------------------------------------------- revisions

/**
 * Canonical JSON for revision digests: object keys sorted by code unit,
 * `undefined` members left out, as `JSON.stringify` would leave them out.
 */
export function canonicalJsonText(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const text = JSON.stringify(value);
    return text === undefined ? 'null' : text;
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((entry) =>
        entry === undefined || typeof entry === 'function'
          ? 'null'
          : canonicalJsonText(entry),
      )
      .join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter(
      (key) => record[key] !== undefined && typeof record[key] !== 'function',
    )
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJsonText(record[key])}`)
    .join(',')}}`;
}

/**
 * The revision of the policies a verdict was judged under: what management
 * resolved for the agent, as the Verifier received it. A Worker computes the
 * same value from management's own resolver.
 */
export function guardPolicyRevision(policies: {
  organizationId?: string;
  agentStatus?: string;
  inbound: unknown;
  outbound: unknown;
}): string {
  return `p1-${sha256Hex(
    canonicalJsonText({
      organizationId: policies.organizationId ?? null,
      agentStatus: policies.agentStatus ?? null,
      inbound: policies.inbound,
      outbound: policies.outbound,
    }),
  )}`;
}
