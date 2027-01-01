// SPDX-License-Identifier: Apache-2.0

/**
 * The Verifier's archive and commitment decisions for sealed organizations
 * (internal design notes, "The Verifier").
 *
 * Every archive site asks `prepareArchive` what to write, and archives only
 * on `write`. For an organization that is sealed, or whose state is unknown,
 * this never calls `encryptForManagement`: nothing is wrapped to the
 * management archive key or Spellguard's KMS key, nothing falls back to v2 or
 * v3, and nothing writes the raw message. A seal that fails skips the record.
 *
 * Each party's state is three-valued. `unknown` is any case without current
 * policy data from Management, and it is treated like a failed seal, never
 * like `off`. The newest state per organization, by key-set version, wins
 * over a stale cache entry, so one agent's old bundle can't downgrade an
 * organization another agent's fresh bundle showed as sealed.
 *
 * A key set mixes X25519 key files and AWS KMS RSA keys; each key is checked
 * by its type, and one that fails is a seal failure, never a fallback.
 *
 * What a record says about its seal travels to the reporter through a
 * per-commitment registry: the reporter drops the archive ref of a record
 * that has no archive, copies the state into the record's metadata, and, by
 * each party's state as the site resolved it, scrubs a sealed organization's
 * row after sealing its full checks to that organization (`sealRowChecks`).
 */

import { ed25519 } from '@noble/curves/ed25519.js';
import {
  type AuditCommitment,
  archiveMessage,
  archiveSealedObject,
  getArchiveBackendName,
} from '@spellguard/amp';
import {
  getSessionPublicKey,
  getSessionX25519PublicKey,
} from '@spellguard/ctls/crypto';
import {
  PUBLISHED_X25519_KEYS,
  SEALED_ARCHIVE_MAX_RECIPIENTS,
  type SealRecipient,
  base64ToBytes,
  beginArchiveSeal,
  beginCommitmentKeySeal,
  bytesToBase64,
  checkRsaKmsRecipientKey,
  isPrimeOrderX25519PublicKey,
  parseKmsKeyArn,
  sealArchiveV4,
  sealedKeyId,
} from '@spellguard/sealed-archive';
import { hashPayload } from '../crypto/commitment';
import {
  encryptForManagement,
  getSpellguardArchivePublicKeys,
} from '../crypto/management-encrypt';
import {
  getAgentPolicies,
  getCachedPolicyConfig,
} from '../management/policy-cache';
import {
  clearNewestSealByOrg,
  getSeenSealForOrg,
  isSealConfig,
  newestSealForOrg,
} from './archive-seal-state';
import type {
  ArchiveSealConfig,
  ArchiveSealRecipient,
  ResolvedPolicyConfig,
} from './policy-evaluator-types';

export type PartySeal =
  | { state: 'off' }
  | { state: 'sealed'; organizationId: string; config: ArchiveSealConfig }
  | { state: 'unknown'; reason: string };

/** What a record says about its seal (its `metadata.seal`). */
export interface RecordSealState {
  archive: 'sealed' | 'seal_failed' | 'seal_unknown' | 'none';
  commitment: 'keyed' | 'unverifiable';
  keySets?: Array<{ org: string; version: number }>;
}

export type ArchiveDecision =
  | { kind: 'write'; options: { encryptedEnvelope: string } | undefined }
  | { kind: 'skip' };

const sealStates = new WeakMap<AuditCommitment, RecordSealState>();
const pendingCommitmentKeys = new WeakMap<AuditCommitment, Promise<string>>();
/** Each party's state as the site that decided the commitment resolved it. */
const partySeals = new WeakMap<AuditCommitment, Map<string, PartySeal>>();

/** The write of each record's archive object, by its commitment. */
const archiveWrites = new WeakMap<AuditCommitment, Promise<boolean>>();

let failureLogged = false;

/**
 * Note that `commitment`'s archive object is being written: `write` is what
 * the archive backend answers, the object's id or null when it stored
 * nothing. Every site that writes one calls this, and a row carries an archive
 * ref only for a record noted here: a ref means that an object was written
 * (#2444). Call it before the row is reported.
 */
export function noteArchiveWrite(
  commitment: AuditCommitment,
  write: Promise<string | null>,
): void {
  archiveWrites.set(
    commitment,
    write.then(
      (id) => id !== null,
      () => false,
    ),
  );
}

/**
 * The write of `commitment`'s archive object, resolving to whether it was
 * stored, or undefined when its content isn't archived. Never rejects.
 */
export function archiveWriteOf(
  commitment: AuditCommitment,
): Promise<boolean> | undefined {
  return archiveWrites.get(commitment);
}

/** The seal state recorded for a commitment, if its organization is sealed. */
export function sealStateOf(
  commitment: AuditCommitment,
): RecordSealState | undefined {
  return sealStates.get(commitment);
}

function recordPartySeals(
  commitment: AuditCommitment,
  parties: ReadonlyArray<{ agentId: string }>,
  seals: readonly PartySeal[],
): void {
  const byAgent = partySeals.get(commitment) ?? new Map<string, PartySeal>();
  parties.forEach((p, i) => byAgent.set(p.agentId, seals[i]));
  partySeals.set(commitment, byAgent);
}

/**
 * The seal state of the organization a row reported for `agentId` belongs
 * to: as the site that decided `commitment` resolved it for that agent, so a
 * row is scrubbed by the same answer its record was sealed by, or else from
 * the agent's cached policies (unknown when there are none).
 */
export function rowSealOf(
  commitment: AuditCommitment,
  agentId: string,
): PartySeal {
  const decided = partySeals.get(commitment)?.get(agentId);
  if (decided) return decided;
  if (!process.env.MANAGEMENT_URL) return { state: 'off' };
  return partySealFromConfig(getCachedPolicyConfig(agentId));
}

/**
 * The commitment-key object being sealed for an unarchived record, if any.
 * Resolves to the v4 envelope text; rejects when the seal failed.
 */
export function pendingCommitmentKeyOf(
  commitment: AuditCommitment,
): Promise<string> | undefined {
  return pendingCommitmentKeys.get(commitment);
}

const KEY_HEX = /^[0-9a-f]{64}$/;

/** A party's seal state from its policy bundle. */
export function partySealFromConfig(
  config:
    | Pick<ResolvedPolicyConfig, 'organizationId' | 'archiveSeal'>
    | null
    | undefined,
): PartySeal {
  // Without Management (local policies, the open-source setup) nothing can be
  // sealed: there is no key set to seal to.
  if (!process.env.MANAGEMENT_URL) return { state: 'off' };
  if (!config) return { state: 'unknown', reason: 'no policy data' };
  // A Management that predates sealing sends no field and can't have sealed
  // an organization. One that supports it always sends the field, so a
  // missing field for an organization this process has seen sealed is a
  // bundle that lost it (a rollback, a stale replica): doubt, not off.
  if (config.archiveSeal === undefined) {
    const seen = config.organizationId
      ? getSeenSealForOrg(config.organizationId)
      : undefined;
    return seen?.mode === 'sealed'
      ? {
          state: 'unknown',
          reason: 'seal state missing for a sealed organization',
        }
      : { state: 'off' };
  }
  if (!isSealConfig(config.archiveSeal)) {
    return { state: 'unknown', reason: 'malformed seal state' };
  }
  const orgId = config.organizationId;
  if (!orgId) {
    return config.archiveSeal.mode === 'sealed'
      ? { state: 'unknown', reason: 'sealed without an organization' }
      : { state: 'off' };
  }
  const effective = newestSealForOrg(orgId, config.archiveSeal);
  return effective.mode === 'sealed'
    ? { state: 'sealed', organizationId: orgId, config: effective }
    : { state: 'off' };
}

/** A party's seal state, from the policies the caller holds or the cache. */
export async function resolvePartySeal(
  agentId: string,
  known?: ResolvedPolicyConfig | null,
): Promise<PartySeal> {
  if (!process.env.MANAGEMENT_URL) return { state: 'off' };
  // `null` is policy data the caller already failed to get: unknown, with no
  // second fetch against a Management that just didn't answer.
  return partySealFromConfig(
    known === undefined ? await getAgentPolicies(agentId) : known,
  );
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Keys whose private halves Spellguard holds: the management archive keys
 * (current and legacy) and this Verifier's own session key. A record sealed
 * to one of them would not be sealed, so it is refused. The prime-order check
 * in `planRecipients` stops a torsion-shifted copy slipping past this list.
 */
function spellguardHeldKeys(): Uint8Array[] {
  const keys = getSpellguardArchivePublicKeys();
  const session = getSessionX25519PublicKey();
  if (session && /^[0-9a-f]{64}$/i.test(session)) {
    keys.push(hexToBytes(session.toLowerCase()));
  }
  // The X25519 form of this Verifier's Ed25519 session key.
  const signing = getSessionPublicKey();
  if (signing && /^[0-9a-f]{64}$/i.test(signing)) {
    try {
      keys.push(ed25519.utils.toMontgomery(hexToBytes(signing.toLowerCase())));
    } catch {
      // Not a valid Ed25519 point; nothing to refuse for it.
    }
  }
  return keys;
}

type SealPlan =
  | {
      ok: true;
      recipients: SealRecipient[];
      keySets: Array<{ org: string; version: number }>;
    }
  | { ok: false; reason: string };

const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Canonical padded base64 only, or null. */
function decodeCanonicalBase64(value: string): Uint8Array | null {
  if (value.length === 0 || !BASE64.test(value)) return null;
  try {
    const bytes = base64ToBytes(value);
    return bytesToBase64(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * One key of a sealed organization's set, checked by its type
 * (internal design notes, "Verifier checks"), or why it can't
 * be sealed to:
 *   - `x25519`: 32 bytes as lowercase hex, canonical, in the prime-order
 *     subgroup, not a key Spellguard holds and not a published key;
 *   - `aws-kms-rsa`: canonical base64 of the exact canonical DER of an
 *     RSA-4096 key with exponent 65537, not a published RSA key, with a full
 *     KMS key ARN (never an alias);
 *   - and its id the SHA-256 of that encoding.
 * Any other type, or a field that belongs to the other type, is refused.
 */
function recipientFor(
  r: ArchiveSealRecipient,
  org: string,
  spellguardKeys: readonly Uint8Array[],
): SealRecipient | { refused: string } {
  if (typeof r.keyId !== 'string' || !KEY_HEX.test(r.keyId)) {
    return { refused: 'a key id is not 64 lowercase hex characters' };
  }
  if (typeof r.publicKey !== 'string') {
    return { refused: 'a key has no public key' };
  }
  switch (r.type) {
    case 'x25519':
      return x25519Recipient(r, org, spellguardKeys);
    case 'aws-kms-rsa':
      return kmsRecipient(r, org);
    default:
      return { refused: 'a key has an unknown type' };
  }
}

function x25519Recipient(
  r: ArchiveSealRecipient,
  org: string,
  spellguardKeys: readonly Uint8Array[],
): SealRecipient | { refused: string } {
  if (r.keyArn !== undefined) {
    return { refused: 'an X25519 key carries a KMS key ARN' };
  }
  if (!KEY_HEX.test(r.publicKey)) {
    return { refused: 'an X25519 key is not 64 lowercase hex characters' };
  }
  const publicKey = hexToBytes(r.publicKey);
  if (!isPrimeOrderX25519PublicKey(publicKey)) {
    return {
      refused:
        'a key is not a canonical X25519 key in the prime-order subgroup',
    };
  }
  if (sealedKeyId(publicKey) !== r.keyId) {
    return { refused: 'a key id does not match its key' };
  }
  if (spellguardKeys.some((k) => sameBytes(publicKey, k))) {
    return { refused: 'a recipient is a key Spellguard holds' };
  }
  if (PUBLISHED_X25519_KEYS.includes(r.publicKey)) {
    return { refused: 'a recipient key is published' };
  }
  return { type: 'x25519', keyId: r.keyId, publicKey, organizationId: org };
}

function kmsRecipient(
  r: ArchiveSealRecipient,
  org: string,
): SealRecipient | { refused: string } {
  const spki = decodeCanonicalBase64(r.publicKey);
  if (!spki) {
    return { refused: 'an AWS KMS key is not canonical base64' };
  }
  const checked = checkRsaKmsRecipientKey(spki);
  if (!checked.ok) {
    return { refused: `an AWS KMS key is refused (${checked.code})` };
  }
  if (checked.kid !== r.keyId) {
    return { refused: 'a key id does not match its key' };
  }
  if (typeof r.keyArn !== 'string' || !parseKmsKeyArn(r.keyArn)) {
    return { refused: 'an AWS KMS key has no full KMS key ARN' };
  }
  return {
    type: 'aws-kms-rsa',
    keyId: r.keyId,
    keyArn: r.keyArn,
    publicKeySpki: checked.canonicalDer,
    organizationId: org,
  };
}

/**
 * The recipients for the sealed parties: each organization's keys, of either
 * type, every key checked, at most 16 in all. A key two organizations both
 * registered can't be represented (the header lists each key once, under one
 * organization), so it fails the seal, as does any other doubt.
 */
function planRecipients(
  parties: ReadonlyArray<Extract<PartySeal, { state: 'sealed' }>>,
): SealPlan {
  const spellguardKeys = spellguardHeldKeys();
  const seen = new Set<string>();
  const recipients: SealRecipient[] = [];
  const keySets: Array<{ org: string; version: number }> = [];
  for (const party of parties) {
    const org = party.organizationId;
    if (keySets.some((k) => k.org === org)) continue;
    keySets.push({ org, version: party.config.keySetVersion });
    if (party.config.recipients.length === 0) {
      return {
        ok: false,
        reason: 'a sealed organization has no key of its own',
      };
    }
    for (const r of party.config.recipients) {
      const recipient = recipientFor(r, org, spellguardKeys);
      if ('refused' in recipient) {
        return { ok: false, reason: recipient.refused };
      }
      if (seen.has(recipient.keyId)) {
        return {
          ok: false,
          reason: 'a key is listed twice, or by two organizations',
        };
      }
      seen.add(recipient.keyId);
      recipients.push(recipient);
    }
  }
  if (recipients.length > SEALED_ARCHIVE_MAX_RECIPIENTS) {
    return { ok: false, reason: 'too many recipients' };
  }
  return { ok: true, recipients, keySets };
}

function randomHex(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A commitment nobody can check: a random value, labelled `unverifiable`, in
 * place of a plain hash that would let a reader test guesses.
 */
export function markUnverifiable(
  commitment: AuditCommitment,
  archive: RecordSealState['archive'],
): void {
  commitment.hash = randomHex();
  sealStates.set(commitment, { archive, commitment: 'unverifiable' });
}

function reportFailure(kind: string, reason: string, messageId: string): void {
  if (!failureLogged) {
    failureLogged = true;
    console.error(
      kind === 'seal_unknown'
        ? `[ArchiveSeal] SECURITY DEGRADATION: a record's seal state is unknown (${reason}), so it is handled as sealed and not sealable: NOT archived in any form, and its commitment is unverifiable. The organization may not be sealed at all. Logged in full once per process; later ones log one line each.`
        : `[ArchiveSeal] SECURITY DEGRADATION: a record of a sealed organization could not be sealed (${kind}: ${reason}). It is NOT archived in any form, and its commitment is unverifiable. Logged in full once per process; later failures log one line each.`,
    );
  }
  console.error(`[ArchiveSeal] ${kind} for ${messageId}: ${reason}`);
}

/**
 * What an archive site writes for a message (`plaintext`, the JSON envelope
 * the archive holds), given the agents whose records will reference it.
 * Pass the policies the caller already holds, so no extra fetch is made.
 *
 * Sealed: v4 to the union of the sealed parties' keys, and the commitment
 * becomes the keyed one. Unknown, or a failed seal: skip, and the commitment
 * becomes unverifiable. All off: exactly what the site wrote before.
 */
export async function prepareArchive(input: {
  commitment: AuditCommitment;
  plaintext: string;
  parties: ReadonlyArray<{
    agentId: string;
    policies?: ResolvedPolicyConfig | null;
  }>;
}): Promise<ArchiveDecision> {
  const seals = await Promise.all(
    input.parties.map((p) => resolvePartySeal(p.agentId, p.policies)),
  );
  recordPartySeals(input.commitment, input.parties, seals);
  const unknown = seals.find((s) => s.state === 'unknown');
  if (unknown && unknown.state === 'unknown') {
    markUnverifiable(input.commitment, 'seal_unknown');
    reportFailure('seal_unknown', unknown.reason, input.commitment.messageId);
    return { kind: 'skip' };
  }
  const sealed = seals.filter(
    (s): s is Extract<PartySeal, { state: 'sealed' }> => s.state === 'sealed',
  );
  if (sealed.length === 0) {
    const envelope = await encryptForManagement(input.plaintext);
    return {
      kind: 'write',
      options: envelope ? { encryptedEnvelope: envelope } : undefined,
    };
  }

  const plan = planRecipients(sealed);
  if (!plan.ok) {
    markUnverifiable(input.commitment, 'seal_failed');
    reportFailure('seal_failed', plan.reason, input.commitment.messageId);
    return { kind: 'skip' };
  }
  try {
    const bytes = new TextEncoder().encode(input.plaintext);
    const out = await sealArchiveV4({
      kind: 'archive',
      record: input.commitment.messageId,
      keySets: plan.keySets,
      recipients: plan.recipients,
      plaintext: bytes,
      committed: bytes,
    });
    if (!out.commitment) throw new Error('an archive has a commitment');
    input.commitment.hash = out.commitment;
    sealStates.set(input.commitment, {
      archive: 'sealed',
      commitment: 'keyed',
      keySets: plan.keySets,
    });
    return { kind: 'write', options: { encryptedEnvelope: out.envelope } };
  } catch (error) {
    markUnverifiable(input.commitment, 'seal_failed');
    reportFailure(
      'seal_failed',
      error instanceof Error ? error.message : String(error),
      input.commitment.messageId,
    );
    return { kind: 'skip' };
  }
}

/**
 * For a message the Verifier could not decrypt, a site used to archive the raw
 * message, which is encrypted only to this Verifier's own key. That stays for
 * parties that aren't sealed; a sealed or unknown party gets nothing written,
 * and the commitment is labelled unverifiable.
 */
export async function rawArchiveDecision(
  commitment: AuditCommitment,
  parties: ReadonlyArray<{
    agentId: string;
    policies?: ResolvedPolicyConfig | null;
  }>,
): Promise<ArchiveDecision> {
  const seals = await Promise.all(
    parties.map((p) => resolvePartySeal(p.agentId, p.policies)),
  );
  recordPartySeals(commitment, parties, seals);
  if (seals.every((s) => s.state === 'off')) {
    return { kind: 'write', options: undefined };
  }
  // Undecryptable content can't be sealed: for a sealed party that is a
  // failed seal, and it says so.
  markUnverifiable(
    commitment,
    seals.some((s) => s.state === 'unknown') ? 'seal_unknown' : 'seal_failed',
  );
  return { kind: 'skip' };
}

/**
 * The seal state of a leg's agent, recorded for the commitment. Synchronous,
 * so it reads the cached policies: every caller fetched the agent's policies
 * before evaluating the content it commits to.
 */
function legParty(commitment: AuditCommitment, agentId: string): PartySeal {
  // Without Management nothing is sealed, and there is no cache to read.
  const party: PartySeal = process.env.MANAGEMENT_URL
    ? partySealFromConfig(getCachedPolicyConfig(agentId))
    : { state: 'off' };
  recordPartySeals(commitment, [{ agentId }], [party]);
  return party;
}

/**
 * The largest leg content that is archived, in UTF-8 bytes: about a million
 * tokens, and the largest attachment a message brings to the archive on
 * Workers. Archiving holds several copies of the content for a moment, and
 * there every agent's traffic goes through one 128 MB object: a prompt at the
 * gateway's 16 MB limit took 110 MB more.
 */
export const LEG_ARCHIVE_MAX_BYTES = 4 * 1024 * 1024;

/**
 * The commitment and the archive object of a leg whose content is kept: a tool
 * check (the call's arguments, or its result) and a model call (the prompt, or
 * the completion). `content` is the string its policies read.
 *
 * The commitment is ready when this returns, and the leg never waits for the
 * archive: encrypting and storing the object goes on in the background, and
 * the reporter holds the row until the write has answered. The object holds
 * what a message's does, and only the encrypted envelope: with no archive key
 * nothing is stored.
 *
 * Off: the plain SHA-256 of the content, and an object Management can open.
 * Sealed: v4 to the organization's keys alone, with the keyed commitment.
 * Unknown, or a seal that fails: nothing is stored in any form, and the
 * commitment is unverifiable. Over `LEG_ARCHIVE_MAX_BYTES`: committed to, as
 * content that isn't archived is (`commitLegContent`).
 */
export function archiveLegContent(
  commitment: AuditCommitment,
  agentId: string,
  content: string,
  direction: 'inbound' | 'outbound',
): void {
  const size = Buffer.byteLength(content, 'utf8');
  if (size > LEG_ARCHIVE_MAX_BYTES) {
    console.warn(
      `[ArchiveSeal] The content of ${commitment.messageId} is ${size} bytes, over the ${LEG_ARCHIVE_MAX_BYTES} that are archived; its row keeps the commitment only.`,
    );
    commitLegContent(commitment, agentId, content);
    return;
  }
  const party = legParty(commitment, agentId);
  const plaintext = JSON.stringify({
    sender: commitment.sender,
    recipient: commitment.recipient,
    content,
    timestamp: new Date(commitment.timestamp).toISOString(),
    direction,
    attestationLevel: commitment.attestationLevel,
  });
  if (party.state === 'off') {
    commitment.hash = hashPayload(content);
    noteArchiveWrite(
      commitment,
      storeLeg(commitment, encryptForManagement(plaintext)),
    );
    return;
  }
  const sealed = sealLeg(commitment, party, plaintext);
  if (sealed) noteArchiveWrite(commitment, storeLeg(commitment, sealed));
}

/**
 * Seal a leg's archive object to its sealed organization and set the keyed
 * commitment. Null, with the commitment unverifiable, when it can't be sealed.
 */
function sealLeg(
  commitment: AuditCommitment,
  party: Exclude<PartySeal, { state: 'off' }>,
  plaintext: string,
): Promise<string> | null {
  const fail = (
    archive: 'seal_unknown' | 'seal_failed',
    reason: string,
  ): null => {
    markUnverifiable(commitment, archive);
    reportFailure(archive, reason, commitment.messageId);
    return null;
  };
  if (party.state === 'unknown') return fail('seal_unknown', party.reason);
  const plan = planRecipients([party]);
  if (!plan.ok) return fail('seal_failed', plan.reason);
  try {
    const { commitment: hash, sealed } = beginArchiveSeal({
      record: commitment.messageId,
      keySets: plan.keySets,
      recipients: plan.recipients,
      plaintext: new TextEncoder().encode(plaintext),
    });
    commitment.hash = hash;
    sealStates.set(commitment, {
      archive: 'sealed',
      commitment: 'keyed',
      keySets: plan.keySets,
    });
    return sealed;
  } catch (error) {
    return fail(
      'seal_failed',
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** Store a leg's encrypted envelope as its commitment's archive object. */
async function storeLeg(
  commitment: AuditCommitment,
  envelope: Promise<string | null>,
): Promise<string | null> {
  try {
    const encryptedEnvelope = await envelope;
    if (!encryptedEnvelope) return null;
    return await archiveMessage(
      {
        id: commitment.messageId,
        sender: commitment.sender,
        recipient: commitment.recipient,
        // Never stored: with an envelope, the object is the envelope alone.
        encryptedPayload: '',
        timestamp: commitment.timestamp,
      },
      commitment,
      { encryptedEnvelope },
    );
  } catch (error) {
    console.error(
      `[ArchiveSeal] Could not archive ${commitment.messageId} to ${getArchiveBackendName()}: ${error instanceof Error ? error.message : error}`,
    );
    return null;
  }
}

/**
 * The commitment for content that isn't archived (an egress check, a policy
 * test). Sealed: keyed, with the commitment key sealed for the organization
 * (`pendingCommitmentKeyOf`, which the reporter waits for). Unknown or failed:
 * unverifiable. Off: the plain SHA-256 of the content, as before.
 */
export function commitLegContent(
  commitment: AuditCommitment,
  agentId: string,
  content: string,
): void {
  const party = legParty(commitment, agentId);
  if (party.state === 'off') {
    commitment.hash = hashPayload(content);
    return;
  }
  commitWithoutArchive(commitment, [party], content);
}

/**
 * The commitment for a record a site reports but doesn't archive: a message
 * blocked before delivery, or one blocked because policy data was missing.
 * The site has already set the plain hash; it stays only when every party is
 * off. Otherwise it becomes keyed (sealed) or unverifiable (unknown, failed),
 * as in `commitLegContent`. Pass the policies the caller holds; a party
 * without them is fetched, and still missing is unknown.
 */
export async function commitUnarchived(input: {
  commitment: AuditCommitment;
  content: string;
  parties: ReadonlyArray<{
    agentId: string;
    policies?: ResolvedPolicyConfig | null;
  }>;
}): Promise<void> {
  if (!process.env.MANAGEMENT_URL) return;
  const seals = await Promise.all(
    input.parties.map((p) => resolvePartySeal(p.agentId, p.policies)),
  );
  recordPartySeals(input.commitment, input.parties, seals);
  if (seals.every((s) => s.state === 'off')) return;
  commitWithoutArchive(input.commitment, seals, input.content);
}

function commitWithoutArchive(
  commitment: AuditCommitment,
  seals: readonly PartySeal[],
  content: string,
): void {
  const unknown = seals.find((s) => s.state === 'unknown');
  if (unknown && unknown.state === 'unknown') {
    markUnverifiable(commitment, 'none');
    reportFailure('seal_unknown', unknown.reason, commitment.messageId);
    return;
  }
  const sealedParties = seals.filter(
    (s): s is Extract<PartySeal, { state: 'sealed' }> => s.state === 'sealed',
  );
  const plan = planRecipients(sealedParties);
  if (!plan.ok) {
    markUnverifiable(commitment, 'none');
    reportFailure('seal_failed', plan.reason, commitment.messageId);
    return;
  }
  try {
    const { commitment: hash, sealed } = beginCommitmentKeySeal({
      record: commitment.messageId,
      keySets: plan.keySets,
      recipients: plan.recipients,
      committed: new TextEncoder().encode(content),
    });
    commitment.hash = hash;
    sealStates.set(commitment, {
      archive: 'none',
      commitment: 'keyed',
      keySets: plan.keySets,
    });
    // The reporter handles a rejection; never leave it unhandled meanwhile.
    sealed.catch(() => undefined);
    pendingCommitmentKeys.set(commitment, sealed);
  } catch (error) {
    markUnverifiable(commitment, 'none');
    reportFailure(
      'seal_failed',
      error instanceof Error ? error.message : String(error),
      commitment.messageId,
    );
  }
}

/** Where a row's sealed policy checks are stored: its archive ref. */
export function sealedChecksRef(rowId: string): string {
  return `checks-${rowId}`;
}

/** A row's policy checks, sealed and stored (`sealRowChecks`). */
export interface SealedRowChecks {
  /** The archive ref the object is stored under. */
  ref: string;
  /** Lowercase hex SHA-256 of the envelope text exactly as stored. */
  sha256: string;
}

/**
 * Seal one audit row's full policy checks (`checksJson`, taken before the
 * row was scrubbed) as a v4 `policy-checks` object whose record is the row's
 * id, to the row's own organization's keys only, and store it beside the
 * records under `checks-<row id>` (internal design notes, "The
 * full checks, sealed per row").
 *
 * Only the row's organization: a delivered message's record is sealed to
 * both parties, but the sender's checks quote text its own redaction
 * removed, which the recipient must not read. Rejects when the keys can't be
 * sealed to or the object isn't stored; the row then says `seal_failed` and
 * keeps only its scrubbed checks.
 */
export async function sealRowChecks(
  rowId: string,
  party: Extract<PartySeal, { state: 'sealed' }>,
  checksJson: string,
): Promise<SealedRowChecks> {
  try {
    const plan = planRecipients([party]);
    if (!plan.ok) throw new Error(plan.reason);
    const out = await sealArchiveV4({
      kind: 'policy-checks',
      record: rowId,
      keySets: plan.keySets,
      recipients: plan.recipients,
      plaintext: new TextEncoder().encode(checksJson),
    });
    const ref = sealedChecksRef(rowId);
    if ((await archiveSealedObject(ref, rowId, out.envelope)) !== ref) {
      throw new Error(
        `the ${getArchiveBackendName()} archive did not store it`,
      );
    }
    return { ref, sha256: out.envelopeSha256 };
  } catch (error) {
    // Nothing readable is kept either way: the row is scrubbed regardless.
    console.error(
      `[ArchiveSeal] The policy checks of row ${rowId} could not be sealed (${error instanceof Error ? error.message : String(error)}); the row keeps only its scrubbed checks.`,
    );
    throw error;
  }
}

/** Should a content preview of this agent's traffic leave the Verifier? */
export function previewAllowed(config: ResolvedPolicyConfig | null): boolean {
  return partySealFromConfig(config).state === 'off';
}

/** Test hook: forget every organization's newest state. */
export function resetArchiveSealStateForTests(): void {
  clearNewestSealByOrg();
  failureLogged = false;
}
