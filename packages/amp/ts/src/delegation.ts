// SPDX-License-Identifier: Apache-2.0

/**
 * Verifier-signed transitive delegation envelope (#2811, #2812, #2813).
 *
 * Follows IETF JWT (RFC 7519 `sub`), OAuth 2.0 Token Exchange (RFC 8693 `act`
 * actor chain), and AAIF Identity & Trust WG monotonic capability attenuation:
 *
 *  - `sub` identifies the originating subject/principal (human user or root
 *    workload), distinct from the agent hop chain.
 *  - `act` is the ordered actor chain `[rootAgent, ..., immediateSender]`.
 *  - `constraints` can only stay the same or narrow across hops — never widen.
 *  - Compact wire format: `sgdel1.<base64url(canonicalPayload)>.<base64url(sig)>.<kid>`
 *    so it travels cleanly in both JSON payloads (`_spellguardDelegation`) and
 *    HTTP headers (`X-Spellguard-Delegation`).
 */

export const DELEGATION_TOKEN_PREFIX = 'sgdel1';
export const DEFAULT_DELEGATION_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_DELEGATION_CHAIN_LENGTH = 32;

export const DATA_CLASSIFICATION_LEVELS = [
  'public',
  'internal',
  'confidential',
  'restricted',
] as const;

export type DataClassification = (typeof DATA_CLASSIFICATION_LEVELS)[number];

const CLASSIFICATION_RANK: Record<DataClassification, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

export function isDataClassification(v: unknown): v is DataClassification {
  return (
    typeof v === 'string' &&
    (DATA_CLASSIFICATION_LEVELS as readonly string[]).includes(v)
  );
}

/** One agent hop in the RFC 8693 actor chain. */
export interface DelegationActor {
  agentId: string;
  orgId?: string;
}

/**
 * Standardized protocol constraints carried across delegation hops.
 * Every field attenuates monotonically (narrow-only):
 *  - `maxHopsRemaining`: minimum across hops, decremented by 1 per onward hop
 *  - `allowExternalReDelegation`: logical AND (`false` wins)
 *  - `allowUnattestedTargets`: logical AND (`false` wins; forced `false` for confidential/restricted)
 *  - `dataClassification`: maximum restrictiveness (`restricted > confidential > internal > public`)
 *  - `readOnly`: logical OR (`true` wins)
 *  - `requireHumanApproval`: logical OR (`true` wins)
 *  - `maxLlmSpendUsd` / `maxTransactionUsd` / `maxApiSpendUsd`: minimum non-negative finite USD cap
 */
export interface DelegationConstraints {
  maxHopsRemaining?: number;
  allowExternalReDelegation?: boolean;
  allowUnattestedTargets?: boolean;
  dataClassification?: DataClassification;
  readOnly?: boolean;
  requireHumanApproval?: boolean;
  maxLlmSpendUsd?: number;
  maxTransactionUsd?: number;
  maxApiSpendUsd?: number;
}

export interface DelegationPayload {
  /** Schema version. */
  v: 1;
  /** Originating subject/principal (RFC 7519 `sub`). */
  sub: string;
  /** Ordered actor delegation chain (RFC 8693 `act`). */
  act: DelegationActor[];
  /**
   * Intended recipient bound into the signature so a token issued for agent B
   * cannot be replayed by another authenticated agent or tenant.
   */
  aud?: DelegationActor;
  /**
   * Verifier-generated root delegation ID stable across hops, used to scope
   * cumulative spend ledgers independently of caller-chosen `correlationId`.
   */
  rootJti?: string;
  /** Conversation / session trace correlation ID. */
  correlationId: string;
  /** Unique token ID (for audit traceability and future revocation). */
  jti: string;
  /** Issued-at epoch ms. */
  iat: number;
  /** Expiration epoch ms. */
  exp: number;
  /** Monotonically attenuated delegation constraints. */
  constraints: DelegationConstraints;
}

export type DelegationSignFn = (
  message: Uint8Array,
) => Promise<Uint8Array> | Uint8Array;

export type DelegationVerifyFn = (
  signature: Uint8Array,
  message: Uint8Array,
  kid: string,
) => Promise<boolean> | boolean;

export type DelegationVerifyResult =
  | {
      readonly ok: true;
      readonly payload: DelegationPayload;
      readonly kid: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'malformed'
        | 'unsupported_version'
        | 'invalid_signature'
        | 'expired';
      readonly error: string;
    };

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function minFiniteCap(a?: number, b?: number): number | undefined {
  const validA =
    typeof a === 'number' && Number.isFinite(a) && a >= 0 ? a : undefined;
  const validB =
    typeof b === 'number' && Number.isFinite(b) && b >= 0 ? b : undefined;
  if (validA !== undefined && validB !== undefined) {
    return Math.min(validA, validB);
  }
  return validA ?? validB;
}

function minNonNegativeInt(a?: number, b?: number): number | undefined {
  const validA =
    typeof a === 'number' && Number.isInteger(a) && a >= 0 ? a : undefined;
  const validB =
    typeof b === 'number' && Number.isInteger(b) && b >= 0 ? b : undefined;
  if (validA !== undefined && validB !== undefined) {
    return Math.min(validA, validB);
  }
  return validA ?? validB;
}

/**
 * Normalize and enforce internal invariants on a `DelegationConstraints` object
 * (e.g., `confidential` or `restricted` data automatically disallows unattested
 * downstream targets).
 */
export function normalizeDelegationConstraints(
  input?: DelegationConstraints | null,
): DelegationConstraints {
  if (!input || typeof input !== 'object') return {};
  const out: DelegationConstraints = {};

  const hops = minNonNegativeInt(input.maxHopsRemaining);
  if (hops !== undefined) out.maxHopsRemaining = hops;

  if (typeof input.allowExternalReDelegation === 'boolean') {
    out.allowExternalReDelegation = input.allowExternalReDelegation;
  }

  if (typeof input.allowUnattestedTargets === 'boolean') {
    out.allowUnattestedTargets = input.allowUnattestedTargets;
  }

  if (isDataClassification(input.dataClassification)) {
    out.dataClassification = input.dataClassification;
    if (
      input.dataClassification === 'confidential' ||
      input.dataClassification === 'restricted'
    ) {
      out.allowUnattestedTargets = false;
    }
  }

  if (input.readOnly === true) {
    out.readOnly = true;
  }

  if (input.requireHumanApproval === true) {
    out.requireHumanApproval = true;
  }

  const llmCap = minFiniteCap(input.maxLlmSpendUsd);
  if (llmCap !== undefined) out.maxLlmSpendUsd = llmCap;

  const txCap = minFiniteCap(input.maxTransactionUsd);
  if (txCap !== undefined) out.maxTransactionUsd = txCap;

  const apiCap = minFiniteCap(input.maxApiSpendUsd);
  if (apiCap !== undefined) out.maxApiSpendUsd = apiCap;

  return out;
}

/**
 * Monotonically attenuate two constraint sets — the result is always at least
 * as restrictive as both `parent` and `child` (never widens any permission or
 * cap).
 */
export function attenuateDelegationConstraints(
  parent?: DelegationConstraints | null,
  child?: DelegationConstraints | null,
): DelegationConstraints {
  const p = normalizeDelegationConstraints(parent);
  const c = normalizeDelegationConstraints(child);

  const merged: DelegationConstraints = {};

  const hops = minNonNegativeInt(p.maxHopsRemaining, c.maxHopsRemaining);
  if (hops !== undefined) merged.maxHopsRemaining = hops;

  if (
    p.allowExternalReDelegation === false ||
    c.allowExternalReDelegation === false
  ) {
    merged.allowExternalReDelegation = false;
  } else if (
    p.allowExternalReDelegation === true ||
    c.allowExternalReDelegation === true
  ) {
    merged.allowExternalReDelegation = true;
  }

  if (
    p.allowUnattestedTargets === false ||
    c.allowUnattestedTargets === false
  ) {
    merged.allowUnattestedTargets = false;
  } else if (
    p.allowUnattestedTargets === true ||
    c.allowUnattestedTargets === true
  ) {
    merged.allowUnattestedTargets = true;
  }

  if (p.dataClassification && c.dataClassification) {
    merged.dataClassification =
      CLASSIFICATION_RANK[p.dataClassification] >=
      CLASSIFICATION_RANK[c.dataClassification]
        ? p.dataClassification
        : c.dataClassification;
  } else if (p.dataClassification || c.dataClassification) {
    merged.dataClassification = p.dataClassification ?? c.dataClassification;
  }

  if (p.readOnly === true || c.readOnly === true) {
    merged.readOnly = true;
  }

  if (p.requireHumanApproval === true || c.requireHumanApproval === true) {
    merged.requireHumanApproval = true;
  }

  const llmCap = minFiniteCap(p.maxLlmSpendUsd, c.maxLlmSpendUsd);
  if (llmCap !== undefined) merged.maxLlmSpendUsd = llmCap;

  const txCap = minFiniteCap(p.maxTransactionUsd, c.maxTransactionUsd);
  if (txCap !== undefined) merged.maxTransactionUsd = txCap;

  const apiCap = minFiniteCap(p.maxApiSpendUsd, c.maxApiSpendUsd);
  if (apiCap !== undefined) merged.maxApiSpendUsd = apiCap;

  return normalizeDelegationConstraints(merged);
}

/**
 * Validate raw parsed JSON as a well-formed `DelegationPayload`.
 */
export function validateDelegationPayload(
  raw: unknown,
): DelegationPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.v !== 1) return null;
  if (typeof obj.sub !== 'string' || obj.sub.trim().length === 0) return null;
  if (
    typeof obj.correlationId !== 'string' ||
    obj.correlationId.trim().length === 0
  ) {
    return null;
  }
  if (typeof obj.jti !== 'string' || obj.jti.trim().length === 0) return null;
  if (typeof obj.iat !== 'number' || !Number.isFinite(obj.iat)) return null;
  if (typeof obj.exp !== 'number' || !Number.isFinite(obj.exp)) return null;
  if (obj.exp <= obj.iat) return null;

  if (
    !Array.isArray(obj.act) ||
    obj.act.length === 0 ||
    obj.act.length > MAX_DELEGATION_CHAIN_LENGTH
  ) {
    return null;
  }
  const act: DelegationActor[] = [];
  for (const entry of obj.act) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return null;
    }
    const actor = entry as Record<string, unknown>;
    if (
      typeof actor.agentId !== 'string' ||
      actor.agentId.trim().length === 0
    ) {
      return null;
    }
    if (actor.orgId !== undefined && typeof actor.orgId !== 'string') {
      return null;
    }
    act.push({
      agentId: actor.agentId,
      ...(actor.orgId ? { orgId: actor.orgId } : {}),
    });
  }

  let aud: DelegationActor | undefined;
  if (obj.aud !== undefined) {
    if (!obj.aud || typeof obj.aud !== 'object' || Array.isArray(obj.aud)) {
      return null;
    }
    const rawAud = obj.aud as Record<string, unknown>;
    if (
      typeof rawAud.agentId !== 'string' ||
      rawAud.agentId.trim().length === 0
    ) {
      return null;
    }
    if (rawAud.orgId !== undefined && typeof rawAud.orgId !== 'string') {
      return null;
    }
    aud = {
      agentId: rawAud.agentId,
      ...(rawAud.orgId ? { orgId: rawAud.orgId } : {}),
    };
  }

  let rootJti: string | undefined;
  if (obj.rootJti !== undefined) {
    if (typeof obj.rootJti !== 'string' || obj.rootJti.trim().length === 0) {
      return null;
    }
    rootJti = obj.rootJti;
  }

  if (
    obj.constraints !== undefined &&
    (typeof obj.constraints !== 'object' ||
      obj.constraints === null ||
      Array.isArray(obj.constraints))
  ) {
    return null;
  }

  return {
    v: 1,
    sub: obj.sub,
    act,
    ...(aud ? { aud } : {}),
    ...(rootJti ? { rootJti } : {}),
    correlationId: obj.correlationId,
    jti: obj.jti,
    iat: obj.iat,
    exp: obj.exp,
    constraints: normalizeDelegationConstraints(
      obj.constraints as DelegationConstraints | undefined,
    ),
  };
}

/**
 * Encode and sign a `DelegationPayload` into compact wire format:
 * `sgdel1.<base64url(payloadJson)>.<base64url(sig)>.<kid>`.
 *
 * The signature covers `sgdel1.<base64url(payloadJson)>.<kid>` so the key id
 * is bound to the signed bytes and cannot be substituted.
 */
export async function encodeDelegationToken(
  payload: DelegationPayload,
  kid: string,
  signFn: DelegationSignFn,
): Promise<string> {
  if (!kid || !/^[A-Za-z0-9._:-]+$/.test(kid)) {
    throw new Error('Invalid delegation signing key identifier (kid)');
  }
  const validated = validateDelegationPayload(payload);
  if (!validated) {
    throw new Error('Invalid DelegationPayload');
  }
  const encoder = new TextEncoder();
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(validated)));
  const signingInput = encoder.encode(
    `${DELEGATION_TOKEN_PREFIX}.${payloadB64}.${kid}`,
  );
  const sigBytes = await signFn(signingInput);
  const sigB64 = toBase64Url(sigBytes);
  return `${DELEGATION_TOKEN_PREFIX}.${payloadB64}.${sigB64}.${kid}`;
}

/**
 * Verify a compact signed `DelegationToken` string (format, signature, expiry,
 * and schema). Fails closed on any malformed, tampered, or expired token.
 */
export async function verifyDelegationToken(
  token: string,
  verifyFn: DelegationVerifyFn,
  nowMs: number = Date.now(),
): Promise<DelegationVerifyResult> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 32768) {
    return {
      ok: false,
      reason: 'malformed',
      error: 'Malformed delegation token',
    };
  }
  const parts = token.split('.');
  if (parts.length !== 4) {
    return {
      ok: false,
      reason: 'malformed',
      error: 'Malformed delegation token structure',
    };
  }
  const [prefix, payloadB64, sigB64, kid] = parts;
  if (prefix !== DELEGATION_TOKEN_PREFIX) {
    return {
      ok: false,
      reason: 'unsupported_version',
      error: `Unsupported delegation token version: ${prefix}`,
    };
  }
  if (!kid || !/^[A-Za-z0-9._:-]+$/.test(kid)) {
    return {
      ok: false,
      reason: 'malformed',
      error: 'Malformed delegation key identifier',
    };
  }
  const payloadBytes = fromBase64Url(payloadB64);
  const sigBytes = fromBase64Url(sigB64);
  if (!payloadBytes || !sigBytes) {
    return {
      ok: false,
      reason: 'malformed',
      error: 'Malformed base64url encoding in delegation token',
    };
  }

  const signingInput = new TextEncoder().encode(
    `${DELEGATION_TOKEN_PREFIX}.${payloadB64}.${kid}`,
  );
  let validSig = false;
  try {
    validSig = await verifyFn(sigBytes, signingInput, kid);
  } catch {
    validSig = false;
  }
  if (!validSig) {
    return {
      ok: false,
      reason: 'invalid_signature',
      error: 'Delegation token signature verification failed',
    };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return {
      ok: false,
      reason: 'malformed',
      error: 'Delegation token payload is not valid JSON',
    };
  }

  const payload = validateDelegationPayload(parsedRaw);
  if (!payload) {
    return {
      ok: false,
      reason: 'malformed',
      error: 'Delegation token payload failed schema validation',
    };
  }

  if (nowMs >= payload.exp) {
    return {
      ok: false,
      reason: 'expired',
      error: 'Delegation token has expired',
    };
  }

  return { ok: true, payload, kid };
}
