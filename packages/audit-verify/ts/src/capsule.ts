// SPDX-License-Identifier: Apache-2.0
/**
 * Agent Action Capsules (../../SPEC.md, "Agent Action Capsules", and the
 * capsule-state table in "5. Check the records").
 *
 * The capsule itself is checked with Action State Group's reference library
 * for draft-mih-scitt-agent-action-capsule: its strict JSON decoding, its
 * Class 1 verification and its Producer Envelope verification. This file adds
 * only what is Spellguard's: the profile of the capsule (exactly SPEC.md's
 * members, with their fixed values) and the values it must state.
 */

import {
  decodeCapsuleJson,
  verifyClass1,
  verifyProducerEnvelope,
} from '@action-state-group/agent-action-capsule/core';

/** The draft revision Spellguard's capsules conform to. */
export const CAPSULE_SPEC_VERSION = 'draft-mih-scitt-agent-action-capsule-05';
/** The capsule member holding the signed record's values. */
export const AUDIT_RECORD_MEMBER = 'ai.spellguard.audit_record';
/** The constraint id of every policy check. */
export const POLICY_CHECK_CONSTRAINT = 'ai.spellguard.policy_check';
/** The `verifier_id` of every record Spellguard's control plane writes. */
export const MANAGEMENT_VERIFIER_ID = 'management-worker';
/**
 * The decision each human approval event states (SPEC.md, "Human approval
 * capsules"). No other event type is a person's decision.
 */
export const HUMAN_APPROVAL_DECISIONS: Readonly<Record<string, string>> = {
  'hitl.accepted': 'accept',
  'hitl.rejected': 'reject',
};
/** The event types of a person's decision, which no Management statement uses. */
const PERSON_EVENT_PREFIX = 'hitl.';

const MEMBERS: readonly string[] = [
  'spec_version',
  'format_version',
  'canonicalization_id',
  'capsule_id',
  'action_id',
  'action_type',
  'operator',
  'developer',
  'timestamp',
  'disposition',
  'assurance',
  'constraints',
  AUDIT_RECORD_MEMBER,
].sort();

/** The audit record's fields in order, with their JSON types. */
export const AUDIT_RECORD_FIELDS: ReadonlyArray<
  [string, 'n' | 's' | 's?' | 'a']
> = [
  ['format', 'n'],
  ['id', 's'],
  ['agent_id', 's'],
  ['direction', 's'],
  ['sender_id', 's'],
  ['recipient_id', 's'],
  ['timestamp', 's'],
  ['message_hash', 's'],
  ['attestation_level', 's'],
  ['correlation_id', 's?'],
  ['event_type', 's'],
  ['response_level', 's'],
  ['policy_checks', 'a'],
  ['archive_ref', 's?'],
  ['archive_sha256', 's?'],
  ['verifier_id', 's'],
];

const ASSURANCE = {
  attestation_mode: 'self_attested',
  effect_mode: 'not_applicable',
  ledger_mode: 'standalone',
};

const BLOCKING_LEVELS = new Set(['block', 'quarantine', 'rate_limit']);
const RFC3339_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const ENVELOPE_HEX = /^(?:[0-9a-f]{2})+$/;

export interface CapsulePolicyCheck {
  policy_id: string | null;
  decision: string | null;
  response_level: string | null;
  severity: string | null;
}

/** The disposition SPEC.md gives a response level. */
export function capsuleDisposition(
  responseLevel: string,
): Record<string, unknown> {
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

/** The disposition SPEC.md gives a person's decision. */
export function humanDisposition(decision: string): Record<string, unknown> {
  return { approver: 'human', decision, human_disposed: true };
}

/**
 * Who states a capsule, and so whose key must sign it: Management for a record
 * Management wrote (`verifier_id` management-worker in its audit record), a
 * Verifier for every other. A person's decision is always Management's
 * (SPEC.md, "Management capsules").
 */
export function capsuleSigner(
  capsule: Record<string, unknown>,
): 'verifier' | 'management' {
  const record = capsule[AUDIT_RECORD_MEMBER];
  return isObject(record) && record.verifier_id === MANAGEMENT_VERIFIER_ID
    ? 'management'
    : 'verifier';
}

/** Whether a capsule states a person's decision (`approver` human). */
export function statesPersonsDecision(
  capsule: Record<string, unknown>,
): boolean {
  const disposition = capsule.disposition;
  return isObject(disposition) && disposition.approver === 'human';
}

/**
 * The `metadata` member whose SHA-256 a Management capsule's `message_hash`
 * commits to: the approval statement for a person's decision, the statement
 * for every other record Management wrote.
 */
export function managementStatementMember(
  capsule: Record<string, unknown>,
): 'approval_statement' | 'statement' {
  return statesPersonsDecision(capsule) ? 'approval_statement' : 'statement';
}

/** One constraint record per policy check, in order (SPEC.md). */
export function capsuleConstraints(
  checks: readonly CapsulePolicyCheck[],
): Array<Record<string, unknown>> {
  return checks.map((check) => ({
    id: POLICY_CHECK_CONSTRAINT,
    result: check.decision === 'deny' ? 'fail' : 'pass',
    severity: check.severity ?? 'unspecified',
    blocking:
      check.decision === 'deny' &&
      BLOCKING_LEVELS.has(check.response_level ?? ''),
  }));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameJson(item, b[i]))
    );
  }
  if (isObject(a)) {
    if (!isObject(b)) return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]))
    );
  }
  return a === b;
}

/** The policy checks of an audit record, or null when malformed. */
export function capsulePolicyChecks(
  value: unknown,
): CapsulePolicyCheck[] | null {
  if (!Array.isArray(value)) return null;
  const out: CapsulePolicyCheck[] = [];
  for (const item of value) {
    if (!isObject(item) || Object.keys(item).length !== 4) return null;
    const check: Record<string, string | null> = {};
    for (const name of [
      'policy_id',
      'decision',
      'response_level',
      'severity',
    ]) {
      if (!Object.hasOwn(item, name)) return null;
      const v = item[name];
      if (typeof v !== 'string' && v !== null) return null;
      check[name] = v;
    }
    out.push(check as unknown as CapsulePolicyCheck);
  }
  return out;
}

/** Why a parsed capsule is not Spellguard's profile, or null when it is. */
export function profileProblem(
  capsule: Record<string, unknown>,
): string | null {
  const members = Object.keys(capsule).sort();
  if (
    members.length !== MEMBERS.length ||
    members.some((name, i) => name !== MEMBERS[i])
  ) {
    const extra = members.filter((name) => !MEMBERS.includes(name));
    const missing = MEMBERS.filter((name) => !members.includes(name));
    return [
      extra.length ? `it has ${extra.join(', ')}` : '',
      missing.length ? `it lacks ${missing.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' and ');
  }
  if (capsule.spec_version !== CAPSULE_SPEC_VERSION) {
    return `spec_version is not ${CAPSULE_SPEC_VERSION}`;
  }
  if (capsule.format_version !== '4' || capsule.canonicalization_id !== 'jcs') {
    return 'it is not format 4 with JCS';
  }
  if (capsule.action_type !== 'decide') return 'action_type is not decide';
  for (const name of ['action_id', 'operator', 'developer', 'timestamp']) {
    if (typeof capsule[name] !== 'string') return `${name} is not a string`;
  }
  if (!RFC3339_UTC.test(capsule.timestamp as string)) {
    return 'timestamp is not RFC 3339 UTC';
  }
  if (!sameJson(capsule.assurance, ASSURANCE)) {
    return 'assurance is not self_attested, not_applicable, standalone';
  }
  const record = capsule[AUDIT_RECORD_MEMBER];
  if (!isObject(record)) return `${AUDIT_RECORD_MEMBER} is not an object`;
  if (Object.keys(record).length !== AUDIT_RECORD_FIELDS.length) {
    return `${AUDIT_RECORD_MEMBER} does not hold exactly the signed record's values`;
  }
  for (const [name, kind] of AUDIT_RECORD_FIELDS) {
    if (!Object.hasOwn(record, name)) {
      return `${AUDIT_RECORD_MEMBER} has no ${name}`;
    }
    const v = record[name];
    if (kind === 'n' && v !== 1)
      return `${AUDIT_RECORD_MEMBER} is not format 1`;
    if (kind === 's' && typeof v !== 'string') {
      return `${AUDIT_RECORD_MEMBER}.${name} is not a string`;
    }
    if (kind === 's?' && typeof v !== 'string' && v !== null) {
      return `${AUDIT_RECORD_MEMBER}.${name} is not a string or null`;
    }
  }
  const checks = capsulePolicyChecks(record.policy_checks);
  if (!checks) {
    return `${AUDIT_RECORD_MEMBER}.policy_checks is not a list of policy checks`;
  }
  const management = capsuleSigner(capsule) === 'management';
  if (statesPersonsDecision(capsule)) {
    if (!management) {
      return `a person's decision is recorded by ${MANAGEMENT_VERIFIER_ID}, not ${JSON.stringify(record.verifier_id)}`;
    }
    const decision = HUMAN_APPROVAL_DECISIONS[record.event_type as string];
    if (decision === undefined) {
      return `a person's decision is stated only for event_type hitl.accepted or hitl.rejected, not ${JSON.stringify(record.event_type)}`;
    }
    if (!sameJson(capsule.disposition, humanDisposition(decision))) {
      return `its disposition is not the one event_type ${JSON.stringify(record.event_type)} gives`;
    }
    if (checks.length !== 0 || !sameJson(capsule.constraints, [])) {
      return "a person's decision has no policy checks and no constraints";
    }
    return null;
  }
  // Every other capsule, a Verifier's or a Management statement, takes its
  // disposition and constraints from the record. A person's decision event is
  // never a Management statement.
  if (management && String(record.event_type).startsWith(PERSON_EVENT_PREFIX)) {
    return `event_type ${JSON.stringify(record.event_type)} is a person's decision, which Management states only with approver human`;
  }
  if (
    !sameJson(
      capsule.disposition,
      capsuleDisposition(record.response_level as string),
    )
  ) {
    return `its disposition is not the one response_level ${JSON.stringify(record.response_level)} gives`;
  }
  if (!sameJson(capsule.constraints, capsuleConstraints(checks))) {
    return 'its constraints are not the ones its policy checks give';
  }
  return null;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  }
  return out;
}

/**
 * A capsule's Class 1 verification, as the audit checker runs it: the
 * reference library's strict decoding, then its Class 1 checks. `codes` are
 * the error findings when it is not `ok`. The conformance vectors run through
 * this function.
 */
export async function capsuleClass1(
  text: string,
): Promise<{ ok: boolean; capsuleId: string | null; codes: string[] }> {
  let strict: ReturnType<typeof decodeCapsuleJson>;
  try {
    strict = decodeCapsuleJson(text);
  } catch (error) {
    return {
      ok: false,
      capsuleId: null,
      codes: [
        `not a strict JSON object (${error instanceof Error ? error.message : String(error)})`,
      ],
    };
  }
  const result = await verifyClass1(strict);
  const codes = [
    ...new Set(
      result.findings.filter((f) => f.severity === 'error').map((f) => f.code),
    ),
  ];
  return { ok: result.ok, capsuleId: result.capsuleId ?? null, codes };
}

/**
 * A Producer Envelope over `capsuleId`, as the audit checker verifies it: the
 * reference library's verification. `publicKey` is the authenticated key when
 * it verifies. The conformance vectors run through this function.
 */
export async function capsuleEnvelopeKey(
  capsuleId: string,
  envelope: Uint8Array,
): Promise<{ ok: boolean; publicKey: Uint8Array | null; codes: string[] }> {
  const result = await verifyProducerEnvelope(capsuleId, envelope);
  return {
    ok: result.ok && result.publicKey !== undefined,
    publicKey: result.ok && result.publicKey ? result.publicKey : null,
    codes: [...new Set(result.findings.map((f) => f.code))],
  };
}

export type CapsuleCheck =
  | {
      ok: true;
      capsule: Record<string, unknown>;
      capsuleId: string;
      /** The envelope's authenticated 32-byte Ed25519 public key. */
      publicKey: Uint8Array;
    }
  | {
      ok: false;
      code: 'capsule_invalid' | 'capsule_signature_invalid';
      capsuleId?: string;
      message: string;
    };

/**
 * The first three rows of SPEC.md's capsule table: the capsule's Class 1
 * verification, Spellguard's profile, and its Producer Envelope. The caller
 * then matches the envelope's key and compares the stated values.
 */
export async function checkCapsule(
  text: string,
  envelopeHex: string | undefined,
): Promise<CapsuleCheck> {
  const class1 = await capsuleClass1(text);
  if (!class1.ok) {
    return {
      ok: false,
      code: 'capsule_invalid',
      message: `The capsule fails Class 1 verification: ${class1.codes.join(', ') || 'not ok'}.`,
    };
  }
  const capsule = JSON.parse(text) as Record<string, unknown>;
  const capsuleId = capsule.capsule_id as string;
  const problem = profileProblem(capsule);
  if (problem) {
    return {
      ok: false,
      code: 'capsule_invalid',
      capsuleId,
      message: `The capsule is not one Spellguard states: ${problem}.`,
    };
  }
  if (envelopeHex === undefined || !ENVELOPE_HEX.test(envelopeHex)) {
    return {
      ok: false,
      code: 'capsule_signature_invalid',
      capsuleId,
      message: 'The capsule has no Producer Envelope in the export.',
    };
  }
  const envelope = await capsuleEnvelopeKey(capsuleId, fromHex(envelopeHex));
  if (!envelope.ok || !envelope.publicKey) {
    return {
      ok: false,
      code: 'capsule_signature_invalid',
      capsuleId,
      message: `The capsule's Producer Envelope does not verify: ${envelope.codes.join(', ') || 'invalid'}.`,
    };
  }
  return { ok: true, capsule, capsuleId, publicKey: envelope.publicKey };
}
