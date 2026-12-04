// SPDX-License-Identifier: Apache-2.0

/**
 * States each signed audit record as an Agent Action Capsule (issue #8, step
 * 1; the profile is packages/audit-verify/SPEC.md, "Agent Action Capsules").
 *
 * A capsule is the open Evidence Layer's record format
 * (draft-mih-scitt-agent-action-capsule, format 4). The Verifier seals one for
 * each record it signs, beside the signed record, and signs the capsule's id
 * with the same audit signing key in a Producer Envelope: a COSE_Sign1 object
 * whose payload is the id's 32 bytes and whose `kid` is the key's 32-byte
 * public key. Anyone with a conforming capsule verifier can then check the
 * record without Spellguard's code. The capsule states the same values as the
 * signed record, so it adds no claim.
 *
 * Behind `VERIFIER_AUDIT_CAPSULES`. With it off, or with no audit signing key,
 * or for a record whose organization this Verifier does not know, entries are
 * reported exactly as before.
 */

import { sealCapsule } from '@action-state-group/agent-action-capsule/core';
import * as ed from '@noble/ed25519';
import type { AuditRecordValues, AuditSigningKey } from './audit-signing';

/** The draft revision Spellguard's capsules conform to (SPEC.md). */
export const CAPSULE_SPEC_VERSION = 'draft-mih-scitt-agent-action-capsule-05';
/** The capsule member that holds the signed record's values. */
export const AUDIT_RECORD_MEMBER = 'ai.spellguard.audit_record';
/** The constraint id of every policy check. */
export const POLICY_CHECK_CONSTRAINT = 'ai.spellguard.policy_check';
/** The Producer Envelope's content type (the draft's wire profile). */
export const ENVELOPE_CONTENT_TYPE = 'application/agent-action-capsule-id';

const BLOCKING_LEVELS = new Set(['block', 'quarantine', 'rate_limit']);
const PUBLIC_KEY_HEX = /^[0-9a-f]{64}$/;
const CAPSULE_ID = /^[0-9a-f]{64}$/;
const RFC3339_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** True when `VERIFIER_AUDIT_CAPSULES` turns capsules on. */
export function capsulesEnabled(
  value: string | undefined = process.env.VERIFIER_AUDIT_CAPSULES,
): boolean {
  const flag = value?.trim().toLowerCase();
  return flag === '1' || flag === 'true';
}

export interface CapsuleDisposition {
  approver: 'policy';
  decision: 'accept' | 'reject';
  human_disposed: false;
  verdict_class?: 'blocked' | 'denied';
}

/** The disposition SPEC.md gives a response level. */
export function capsuleDisposition(responseLevel: string): CapsuleDisposition {
  if (responseLevel === 'block' || responseLevel === 'quarantine') {
    return {
      approver: 'policy',
      decision: 'reject',
      human_disposed: false,
      verdict_class: 'blocked',
    };
  }
  if (responseLevel === 'rate_limit') {
    return {
      approver: 'policy',
      decision: 'reject',
      human_disposed: false,
      verdict_class: 'denied',
    };
  }
  return { approver: 'policy', decision: 'accept', human_disposed: false };
}

export interface CapsuleConstraint {
  id: typeof POLICY_CHECK_CONSTRAINT;
  result: 'pass' | 'fail';
  severity: string;
  blocking: boolean;
}

/** One constraint record per policy check, in order (SPEC.md). */
export function capsuleConstraints(
  checks: AuditRecordValues['policy_checks'],
): CapsuleConstraint[] {
  return checks.map((check) => ({
    id: POLICY_CHECK_CONSTRAINT,
    result: check.decision === 'deny' ? 'fail' : 'pass',
    severity: check.severity ?? 'unspecified',
    blocking:
      check.decision === 'deny' &&
      BLOCKING_LEVELS.has(check.response_level ?? ''),
  }));
}

/**
 * The capsule for a signed record: SPEC.md's members, sealed (its
 * `capsule_id` computed) by the reference library. `values` must be the
 * values the record was signed with.
 */
export async function sealAuditCapsule(
  values: AuditRecordValues,
  organizationId: string,
): Promise<{ capsule: string; capsuleId: string }> {
  if (!RFC3339_UTC.test(values.timestamp)) {
    throw new Error('audit record timestamp is not RFC 3339 UTC');
  }
  const body = {
    spec_version: CAPSULE_SPEC_VERSION,
    format_version: '4' as const,
    canonicalization_id: 'jcs' as const,
    action_id: values.id,
    action_type: 'decide' as const,
    operator: organizationId,
    developer: values.agent_id,
    timestamp: values.timestamp,
    disposition: capsuleDisposition(values.response_level),
    assurance: {
      attestation_mode: 'self_attested',
      effect_mode: 'not_applicable',
      ledger_mode: 'standalone',
    },
    constraints: capsuleConstraints(values.policy_checks),
    [AUDIT_RECORD_MEMBER]: { format: 1, ...values },
  };
  const sealed = await sealCapsule(body);
  return { capsule: JSON.stringify(sealed), capsuleId: sealed.capsule_id };
}

// ── Producer Envelope (the draft's "Producer Envelope wire profile") ─────────

const encoder = new TextEncoder();

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** A CBOR head in its shortest form (preferred serialization). */
function head(major: number, length: number): Uint8Array {
  if (length < 24) return Uint8Array.of((major << 5) | length);
  if (length < 256) return Uint8Array.of((major << 5) | 24, length);
  if (length < 65_536) {
    return Uint8Array.of((major << 5) | 25, length >>> 8, length & 255);
  }
  throw new RangeError('CBOR item too large for a Producer Envelope');
}

const bstr = (value: Uint8Array) => concat(head(2, value.length), value);
const tstr = (value: string) => {
  const bytes = encoder.encode(value);
  return concat(head(3, bytes.length), bytes);
};
const array = (items: Uint8Array[]) => concat(head(4, items.length), ...items);

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

/**
 * The Producer Envelope over `capsuleId`, signed with the audit signing key:
 * tag 18 around [protected, {}, payload, signature]. The protected map holds
 * exactly alg (EdDSA), content type and kid (the raw public key), encoded as
 * the reference library encodes it, so the bytes match its `signCapsuleId`.
 * Returns the envelope's bytes as lowercase hex.
 */
export async function signCapsuleEnvelope(
  capsuleId: string,
  key: AuditSigningKey,
): Promise<string> {
  if (!CAPSULE_ID.test(capsuleId)) {
    throw new Error('capsule id is not 64 lowercase hex characters');
  }
  if (!PUBLIC_KEY_HEX.test(key.publicKey)) {
    throw new Error('audit signing public key is not 64 hex characters');
  }
  const payload = hexBytes(capsuleId);
  const protectedBytes = concat(
    Uint8Array.of(0xa3, 0x03),
    tstr(ENVELOPE_CONTENT_TYPE),
    Uint8Array.of(0x04),
    bstr(hexBytes(key.publicKey)),
    Uint8Array.of(0x01, 0x27),
  );
  const toBeSigned = array([
    tstr('Signature1'),
    bstr(protectedBytes),
    bstr(new Uint8Array()),
    bstr(payload),
  ]);
  const signature = await ed.signAsync(toBeSigned, hexBytes(key.privateKey));
  const envelope = concat(
    Uint8Array.of(0xd2),
    array([
      bstr(protectedBytes),
      Uint8Array.of(0xa0),
      bstr(payload),
      bstr(signature),
    ]),
  );
  return toHex(envelope);
}

/**
 * The capsule and its envelope for a record signed with `values`, or null when
 * capsules are off or the organization is unknown.
 */
export async function auditCapsuleFor(
  values: AuditRecordValues,
  organizationId: string | undefined,
  key: AuditSigningKey,
  enabled: boolean = capsulesEnabled(),
): Promise<{ capsule: string; capsuleEnvelope: string } | null> {
  if (!enabled || !organizationId) return null;
  const { capsule, capsuleId } = await sealAuditCapsule(values, organizationId);
  return {
    capsule,
    capsuleEnvelope: await signCapsuleEnvelope(capsuleId, key),
  };
}
