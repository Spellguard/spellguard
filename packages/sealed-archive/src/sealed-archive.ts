// SPDX-License-Identifier: Apache-2.0

/**
 * Sealed archive, format v4 (internal design notes;
 * packages/audit-verify/SPEC.md, "Sealed archives").
 *
 * A sealed object is readable only with a key its organization holds: an
 * X25519 key file, or an RSA key in the organization's own AWS KMS. Nothing
 * here wraps to a Spellguard key, and nothing falls back to v2 or v3: a
 * caller that can't seal skips the record.
 *
 * Envelope (a JSON text, carried in the S3 wrapper's `encryptedEnvelope` like
 * v3, or stored as is):
 *
 *   { "version": 4, "header": "<header JSON text>",
 *     "recipients": [{ "kid", "enc", "ct" } | { "kid", "ct" }],
 *     "ciphertext": "<base64>" }
 *
 * The header is stored verbatim and its exact UTF-8 bytes are the AAD of the
 * payload and of every X25519 wrap, and are hashed into every KMS wrap, so no
 * reader re-serializes JSON.
 *
 * Construction:
 *   master  = 32 random bytes
 *   PRK     = HKDF-Extract(salt = "spellguard-archive-v4", master)
 *   K_aead  = HKDF-Expand(PRK, "aead-key", 32)
 *   K_kc    = HKDF-Expand(PRK, "key-commitment", 32)   (hex in the header)
 *   K_rc    = HKDF-Expand(PRK, "record-commitment", 32)
 *   payload = AES-256-GCM(K_aead, nonce, pad(plaintext), aad = header)
 *   x25519 wrap  = HPKE base mode, DHKEM(X25519, HKDF-SHA256) / HKDF-SHA256 /
 *                  AES-256-GCM, info = "spellguard-archive-v4 wrap",
 *                  aad = header, pt = master
 *   aws-kms-rsa wrap = RSAES-OAEP-SHA-256(master ‖ SHA-256(header))
 *   commitment = HMAC-SHA256(K_rc, committed bytes)   (archive, commitment-key)
 *
 * HPKE is `@hpke/core` (RFC 9180 on the runtime's WebCrypto, so it runs in
 * Node, Workers and browsers). RSA-OAEP is WebCrypto's. HKDF, HMAC and
 * AES-GCM are the audited `@noble` primitives v2 and v3 already use. Nothing
 * here implements HPKE or OAEP itself.
 */

import {
  Aes256Gcm,
  CipherSuite,
  DhkemX25519HkdfSha256,
  HkdfSha256,
} from '@hpke/core';
import { gcm } from '@noble/ciphers/aes.js';
import { expand, extract } from '@noble/hashes/hkdf';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { isKmsKeyArnShape, parseKmsKeyArn } from './aws';
import { base64ToBytes, bytesToBase64 } from './base64';
import {
  bytesToHex,
  constantTimeEqualBytes,
  constantTimeEqualString,
  randomBytes,
  sha256Hex,
  utf8,
} from './bytes';
import {
  type KmsUnwrapper,
  RSA_KMS_WRAP_LENGTH,
  UnwrapWrongAnswerError,
  rsaOaepSha256Encrypt,
  validateRsaKmsPublicKey,
} from './rsa';
import {
  exactKeysProblem,
  isPlainObject,
  jsonShapeProblem,
} from './strict-json';
import {
  type WebCryptoKeyPair,
  X25519_KEY_LENGTH,
  isPrimeOrderX25519PublicKey,
  sealedKeyId,
  x25519PublicKeyOf,
} from './x25519';

export const SEALED_ARCHIVE_VERSION = 4;
export const SEALED_ARCHIVE_FORMAT = 'spellguard-archive-v4';
/** RFC 9180 identifiers: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-256-GCM. */
export const SEALED_ARCHIVE_SUITE = {
  kem: 0x0020,
  kdf: 0x0001,
  aead: 0x0002,
} as const;
export const SEALED_ARCHIVE_COMMITMENT = 'hmac-sha256';
export const SEALED_ARCHIVE_PADDING = 'padme-256';
/** An object is sealed to at most this many keys. */
export const SEALED_ARCHIVE_MAX_RECIPIENTS = 16;

/**
 * What a v4 object carries, and what its `record` names:
 *   - `archive`: an archived message; the archive ref (the message id).
 *   - `commitment-key`: only a commitment key, for a record with no archived
 *     message; the commitment's message id.
 *   - `policy-checks`: an audit row's full policy checks; the row's id.
 *   - `a2a-task`: an A2A task's content columns; the task id.
 *   - `a2a-message`: one A2A task thread record (a message, a progress note
 *     or the terminal notice), sealed once its delivery settles; the thread
 *     record's id (a message id is unique only within its task).
 * Every kind but `commitment-key` carries a padded, encrypted payload. Only
 * `archive` and `commitment-key` have a keyed commitment; the other three are
 * bound by their header (`kind`, `record`) and the object's SHA-256, which
 * whoever stores the object keeps beside it.
 */
export type SealedKind =
  | 'archive'
  | 'commitment-key'
  | 'policy-checks'
  | 'a2a-task'
  | 'a2a-message';

export const SEALED_KINDS: readonly SealedKind[] = [
  'archive',
  'commitment-key',
  'policy-checks',
  'a2a-task',
  'a2a-message',
];

/** Kinds with a keyed record commitment (the row's `message_hash`). */
export function hasRecordCommitment(kind: SealedKind): boolean {
  return kind === 'archive' || kind === 'commitment-key';
}

/** Kinds with an encrypted payload. */
export function hasPayload(kind: SealedKind): boolean {
  return kind !== 'commitment-key';
}

export type RecipientType = 'x25519' | 'aws-kms-rsa';
export const RECIPIENT_TYPES: readonly RecipientType[] = [
  'x25519',
  'aws-kms-rsa',
];

const HPKE_INFO = 'spellguard-archive-v4 wrap';
const HKDF_SALT = 'spellguard-archive-v4';
const MASTER_LENGTH = 32;
const KMS_WRAP_PLAINTEXT_LENGTH = 64;
const NONCE_LENGTH = 12;
const WRAPPED_MASTER_LENGTH = MASTER_LENGTH + 16;
const KEY_ID = /^[0-9a-f]{64}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_RECORD_LENGTH = 255;
const MIN_PADDED_LENGTH = 256;

/** One key a record is sealed to. */
export type SealRecipient =
  | {
      type: 'x25519';
      /** Lowercase hex SHA-256 of `publicKey`. */
      keyId: string;
      /** Raw 32-byte X25519 public key. */
      publicKey: Uint8Array;
      /** The organization whose key this is. */
      organizationId: string;
    }
  | {
      type: 'aws-kms-rsa';
      /** Lowercase hex SHA-256 of `publicKeySpki`. */
      keyId: string;
      /** The full KMS key ARN, as registered. */
      keyArn: string;
      /** The key's canonical DER SubjectPublicKeyInfo. */
      publicKeySpki: Uint8Array;
      organizationId: string;
    };

export interface SealInput {
  kind: SealedKind;
  /** What the object is stored under (see `SealedKind`). */
  record: string;
  /** Each sealed organization's key-set version, one entry per organization. */
  keySets: ReadonlyArray<{ org: string; version: number }>;
  recipients: ReadonlyArray<SealRecipient>;
  /** The bytes to seal. Required for every kind but `commitment-key`. */
  plaintext?: Uint8Array;
  /**
   * The bytes the record commitment covers: the plaintext for an archive,
   * the content for a commitment-key object. Absent for the other kinds,
   * which have no commitment.
   */
  committed?: Uint8Array;
}

export interface SealOutput {
  /** The v4 envelope JSON text. */
  envelope: string;
  /** Lowercase hex SHA-256 of `envelope`: what a store keeps beside it. */
  envelopeSha256: string;
  /**
   * Lowercase hex HMAC-SHA256 record commitment (the row's message_hash),
   * for `archive` and `commitment-key` only.
   */
  commitment?: string;
}

/**
 * Fixed randomness, for known-answer vectors only. Production never passes it.
 */
export interface SealDeterminism {
  master: Uint8Array;
  nonce?: Uint8Array;
  /** One HPKE ephemeral IKM per `x25519` recipient, in recipient order. */
  ephemeralIkm: ReadonlyArray<Uint8Array>;
  sealedAt: string;
  /**
   * RSA-OAEP is randomized, so a vector that must reproduce byte for byte
   * passes an encryption with a fixed seed for its `aws-kms-rsa` wraps.
   * Without it the sealer uses WebCrypto, as in production.
   */
  rsaOaepEncrypt?: (
    spkiDer: Uint8Array,
    plaintext: Uint8Array,
  ) => Promise<Uint8Array>;
}

export type HeaderRecipient =
  | { kid: string; org: string; type: 'x25519' }
  | { kid: string; org: string; type: 'aws-kms-rsa'; keyArn: string };

export interface SealedHeader {
  format: string;
  kind: SealedKind;
  suite: { kem: number; kdf: number; aead: number };
  record: string;
  organizations: string[];
  recipients: HeaderRecipient[];
  keySets: Array<{ org: string; version: number }>;
  nonce?: string;
  padding?: string;
  keyCommitment: string;
  commitment: string;
  sealedAt: string;
}

export type SealedArchiveErrorCode =
  | 'invalid_input'
  | 'envelope_mismatch'
  | 'not_sealed'
  | 'malformed'
  | 'unsupported'
  | 'wrong_kind'
  | 'wrong_record'
  | 'wrong_organization'
  | 'recipient_mismatch'
  | 'untrusted_recipient'
  | 'no_matching_key'
  | 'unwrap_failed'
  | 'wrap_header_mismatch'
  | 'key_commitment_mismatch'
  | 'decrypt_failed'
  | 'bad_padding'
  // Disclosure (disclosure.ts).
  | 'not_disclosable'
  | 'bad_support_key'
  | 'disclosure_malformed';

export class SealedArchiveError extends Error {
  readonly code: SealedArchiveErrorCode;
  /** For `untrusted_recipient`: the recipients the caller doesn't trust. */
  readonly untrusted?: HeaderRecipient[];
  constructor(
    code: SealedArchiveErrorCode,
    message: string,
    options?: { cause?: unknown; untrusted?: HeaderRecipient[] },
  ) {
    super(message, options?.cause === undefined ? undefined : options);
    this.name = 'SealedArchiveError';
    this.code = code;
    if (options?.untrusted) this.untrusted = options.untrusted;
  }
}

let suiteSingleton: CipherSuite | null = null;
export function hpkeSuite(): CipherSuite {
  if (!suiteSingleton) {
    suiteSingleton = new CipherSuite({
      kem: new DhkemX25519HkdfSha256(),
      kdf: new HkdfSha256(),
      aead: new Aes256Gcm(),
    });
  }
  return suiteSingleton;
}

/**
 * PADMÉ (Nikitin et al., 2019): round `length` up so only its top
 * floor(log2(floor(log2 length))) + 1 bits can vary. At most 12% overhead.
 */
export function padmeLength(length: number): number {
  if (length < 2) return length;
  const e = Math.floor(Math.log2(length));
  const s = Math.floor(Math.log2(e)) + 1;
  const lastBits = e - s;
  const mask = 2 ** lastBits - 1;
  return Math.ceil(length / (mask + 1)) * (mask + 1);
}

/** Append 0x80, then zeros up to PADMÉ(max(L + 1, 256)). */
function pad(plaintext: Uint8Array): Uint8Array {
  const target = padmeLength(Math.max(plaintext.length + 1, MIN_PADDED_LENGTH));
  const out = new Uint8Array(target);
  out.set(plaintext);
  out[plaintext.length] = 0x80;
  return out;
}

/** Strip the padding `pad` adds, or refuse. */
function unpad(padded: Uint8Array): Uint8Array {
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (
    end < 0 ||
    padded[end] !== 0x80 ||
    padded.length !== padmeLength(Math.max(end + 1, MIN_PADDED_LENGTH))
  ) {
    throw new SealedArchiveError(
      'bad_padding',
      'the record padding is invalid',
    );
  }
  return padded.slice(0, end);
}

interface DerivedKeys {
  aeadKey: Uint8Array;
  keyCommitment: Uint8Array;
  recordCommitment: Uint8Array;
}

function deriveKeys(master: Uint8Array): DerivedKeys {
  const prk = extract(sha256, master, utf8(HKDF_SALT));
  try {
    return {
      aeadKey: expand(sha256, prk, utf8('aead-key'), 32),
      keyCommitment: expand(sha256, prk, utf8('key-commitment'), 32),
      recordCommitment: expand(sha256, prk, utf8('record-commitment'), 32),
    };
  } finally {
    prk.fill(0);
  }
}

function zeroKeys(keys: DerivedKeys): void {
  keys.aeadKey.fill(0);
  keys.keyCommitment.fill(0);
  keys.recordCommitment.fill(0);
}

function assertSealInput(input: SealInput): string[] {
  const fail = (message: string): never => {
    throw new SealedArchiveError('invalid_input', message);
  };
  if (!SEALED_KINDS.includes(input.kind)) fail('unknown kind');
  if (hasPayload(input.kind) && !(input.plaintext instanceof Uint8Array)) {
    fail(`a ${input.kind} object needs a plaintext`);
  }
  if (!hasPayload(input.kind) && input.plaintext !== undefined) {
    fail('a commitment-key object carries no plaintext');
  }
  if (hasRecordCommitment(input.kind)) {
    if (!(input.committed instanceof Uint8Array)) {
      fail('committed bytes missing');
    }
  } else if (input.committed !== undefined) {
    fail(`a ${input.kind} object has no record commitment`);
  }
  if (
    typeof input.record !== 'string' ||
    input.record.length === 0 ||
    input.record.length > MAX_RECORD_LENGTH
  ) {
    fail('record must be a non-empty string of at most 255 characters');
  }
  if (input.recipients.length === 0) fail('no recipients');
  if (input.recipients.length > SEALED_ARCHIVE_MAX_RECIPIENTS) {
    fail(`more than ${SEALED_ARCHIVE_MAX_RECIPIENTS} recipients`);
  }

  const seenKeys = new Set<string>();
  const recipientOrgs: string[] = [];
  for (const r of input.recipients) {
    if (!KEY_ID.test(r.keyId)) {
      fail('recipient key id is not 64 hex characters');
    }
    if (r.type === 'x25519') {
      if (
        !(r.publicKey instanceof Uint8Array) ||
        r.publicKey.length !== X25519_KEY_LENGTH
      ) {
        fail('recipient public key is not 32 bytes');
      }
      if (!isPrimeOrderX25519PublicKey(r.publicKey)) {
        fail(
          'recipient public key is not a canonical X25519 key in the prime-order subgroup',
        );
      }
      if (sealedKeyId(r.publicKey) !== r.keyId) {
        fail('recipient key id does not match its public key');
      }
    } else if (r.type === 'aws-kms-rsa') {
      if (!(r.publicKeySpki instanceof Uint8Array)) {
        fail('recipient public key missing');
      }
      const checked = validateRsaKmsPublicKey(r.publicKeySpki);
      if (!checked.ok) {
        fail(`recipient RSA public key refused: ${checked.code}`);
      } else if (checked.kid !== r.keyId) {
        fail('recipient key id does not match its public key');
      }
      if (typeof r.keyArn !== 'string' || !parseKmsKeyArn(r.keyArn)) {
        fail('recipient key ARN is not a full KMS key ARN');
      }
    } else {
      fail('unknown recipient type');
    }
    if (seenKeys.has(r.keyId)) fail('duplicate recipient');
    seenKeys.add(r.keyId);
    if (typeof r.organizationId !== 'string' || r.organizationId.length === 0) {
      fail('recipient has no organization');
    }
    if (!recipientOrgs.includes(r.organizationId)) {
      recipientOrgs.push(r.organizationId);
    }
  }

  const keySetOrgs = input.keySets.map((k) => k.org);
  if (
    keySetOrgs.length !== recipientOrgs.length ||
    new Set(keySetOrgs).size !== keySetOrgs.length ||
    !recipientOrgs.every((org) => keySetOrgs.includes(org))
  ) {
    fail('key sets must name exactly the recipients’ organizations');
  }
  for (const k of input.keySets) {
    if (!Number.isSafeInteger(k.version) || k.version < 0) {
      fail('key-set version must be a non-negative integer');
    }
  }
  return recipientOrgs;
}

function headerRecipientOf(r: SealRecipient): HeaderRecipient {
  return r.type === 'aws-kms-rsa'
    ? { kid: r.keyId, org: r.organizationId, type: r.type, keyArn: r.keyArn }
    : { kid: r.keyId, org: r.organizationId, type: r.type };
}

function buildHeader(
  input: SealInput,
  organizations: string[],
  nonce: Uint8Array | undefined,
  keyCommitment: Uint8Array,
  sealedAt: string,
): string {
  // Insertion order is the field order; readers never re-serialize it.
  const header: SealedHeader = {
    format: SEALED_ARCHIVE_FORMAT,
    kind: input.kind,
    suite: { ...SEALED_ARCHIVE_SUITE },
    record: input.record,
    organizations,
    recipients: input.recipients.map(headerRecipientOf),
    keySets: input.keySets.map((k) => ({ org: k.org, version: k.version })),
    ...(nonce
      ? { nonce: bytesToBase64(nonce), padding: SEALED_ARCHIVE_PADDING }
      : {}),
    keyCommitment: bytesToHex(keyCommitment),
    commitment: SEALED_ARCHIVE_COMMITMENT,
    sealedAt,
  };
  return JSON.stringify(header);
}

/**
 * Seal `input` to its recipients. Throws on any problem; the caller treats a
 * throw as a seal failure and skips the record. It never falls back.
 */
export async function sealArchiveV4(
  input: SealInput,
  determinism?: SealDeterminism,
): Promise<SealOutput> {
  assertSealInput(input);
  const x25519Count = input.recipients.filter(
    (r) => r.type === 'x25519',
  ).length;
  if (determinism && determinism.ephemeralIkm.length !== x25519Count) {
    throw new SealedArchiveError(
      'invalid_input',
      'one ephemeral IKM per X25519 recipient',
    );
  }
  const master = determinism
    ? Uint8Array.from(determinism.master)
    : randomBytes(MASTER_LENGTH);
  return sealWithMaster(input, master, determinism);
}

/**
 * For a record whose commitment is needed now, while the wraps are
 * asynchronous. This validates `input` and computes the commitment
 * synchronously, and `sealed` seals the same `master`. `sealed` rejects rather
 * than fall back; the caller then labels the record's commitment
 * `unverifiable`.
 */
function beginSeal(input: SealInput & { committed: Uint8Array }): {
  commitment: string;
  sealed: Promise<string>;
} {
  assertSealInput(input);
  const master = randomBytes(MASTER_LENGTH);
  const keys = deriveKeys(master);
  const commitment = bytesToHex(
    hmac(sha256, keys.recordCommitment, input.committed),
  );
  zeroKeys(keys);
  const sealed = sealWithMaster(input, master).then((out) => out.envelope);
  return { commitment, sealed };
}

/**
 * `beginSeal` for a record with no archived message (an egress check, a policy
 * test): `sealed` is a commitment-key object.
 */
export function beginCommitmentKeySeal(
  input: Omit<SealInput, 'kind' | 'plaintext' | 'committed'> & {
    committed: Uint8Array;
  },
): { commitment: string; sealed: Promise<string> } {
  return beginSeal({ ...input, kind: 'commitment-key' });
}

/**
 * `beginSeal` for a record whose content is archived without its live path
 * waiting (a tool check, a model call): `sealed` is an archive object, and the
 * commitment covers its plaintext, as `sealArchiveV4`'s does.
 */
export function beginArchiveSeal(
  input: Omit<SealInput, 'kind' | 'plaintext' | 'committed'> & {
    plaintext: Uint8Array;
  },
): { commitment: string; sealed: Promise<string> } {
  return beginSeal({ ...input, kind: 'archive', committed: input.plaintext });
}

/** Seal under `master`, which this zeroes when it is done. */
async function sealWithMaster(
  input: SealInput,
  master: Uint8Array,
  determinism?: SealDeterminism,
): Promise<SealOutput> {
  const organizations = assertSealInput(input);
  if (master.length !== MASTER_LENGTH) {
    master.fill(0);
    throw new SealedArchiveError('invalid_input', 'master must be 32 bytes');
  }
  const keys = deriveKeys(master);
  try {
    const nonce = hasPayload(input.kind)
      ? determinism?.nonce
        ? Uint8Array.from(determinism.nonce)
        : randomBytes(NONCE_LENGTH)
      : undefined;
    const header = buildHeader(
      input,
      organizations,
      nonce,
      keys.keyCommitment,
      determinism?.sealedAt ?? new Date().toISOString(),
    );
    const aad = utf8(header);

    let ciphertext: Uint8Array | undefined;
    if (hasPayload(input.kind) && nonce) {
      const padded = pad(input.plaintext as Uint8Array);
      try {
        ciphertext = gcm(keys.aeadKey, nonce, aad).encrypt(padded);
      } finally {
        padded.fill(0);
      }
    }

    const suite = hpkeSuite();
    const info = utf8(HPKE_INFO);
    const headerHash = sha256(aad);
    const recipients: Array<
      { kid: string; enc: string; ct: string } | { kid: string; ct: string }
    > = [];
    let x25519Index = 0;
    for (const r of input.recipients) {
      if (r.type === 'x25519') {
        const ekm = determinism?.ephemeralIkm[x25519Index];
        x25519Index++;
        const recipientPublicKey = await suite.kem.deserializePublicKey(
          r.publicKey,
        );
        const sealed = await suite.seal(
          { recipientPublicKey, info, ...(ekm ? { ekm } : {}) },
          master,
          aad,
        );
        const enc = new Uint8Array(sealed.enc);
        const ct = new Uint8Array(sealed.ct);
        if (
          enc.length !== X25519_KEY_LENGTH ||
          ct.length !== WRAPPED_MASTER_LENGTH
        ) {
          throw new SealedArchiveError(
            'invalid_input',
            'unexpected HPKE output',
          );
        }
        recipients.push({
          kid: r.keyId,
          enc: bytesToBase64(enc),
          ct: bytesToBase64(ct),
        });
      } else {
        const plaintext = new Uint8Array(KMS_WRAP_PLAINTEXT_LENGTH);
        plaintext.set(master, 0);
        plaintext.set(headerHash, MASTER_LENGTH);
        let ct: Uint8Array;
        try {
          ct = await (determinism?.rsaOaepEncrypt ?? rsaOaepSha256Encrypt)(
            r.publicKeySpki,
            plaintext,
          );
        } finally {
          plaintext.fill(0);
        }
        if (ct.length !== RSA_KMS_WRAP_LENGTH) {
          throw new SealedArchiveError(
            'invalid_input',
            'unexpected RSA-OAEP output',
          );
        }
        recipients.push({ kid: r.keyId, ct: bytesToBase64(ct) });
      }
    }

    const envelope = JSON.stringify({
      version: SEALED_ARCHIVE_VERSION,
      header,
      recipients,
      ...(ciphertext ? { ciphertext: bytesToBase64(ciphertext) } : {}),
    });
    const commitment = hasRecordCommitment(input.kind)
      ? bytesToHex(
          hmac(sha256, keys.recordCommitment, input.committed as Uint8Array),
        )
      : undefined;
    return {
      envelope,
      envelopeSha256: sha256Hex(utf8(envelope)),
      ...(commitment ? { commitment } : {}),
    };
  } finally {
    master.fill(0);
    zeroKeys(keys);
  }
}

/** Lowercase hex SHA-256 of the exact envelope text. */
export function envelopeSha256(envelopeText: string): string {
  return sha256Hex(utf8(envelopeText));
}

// ── Opening ─────────────────────────────────────────────────────────────────

/** A key the caller can open with. */
export type OpenKey =
  | {
      type: 'x25519';
      /** Lowercase hex SHA-256 of the matching public key. */
      keyId: string;
      /** Raw 32-byte X25519 private key. */
      privateKey: Uint8Array;
    }
  | {
      type: 'x25519';
      keyId: string;
      /**
       * A WebCrypto X25519 key pair whose private key may be non-extractable
       * (`importX25519KeyPair`): it is used, never read.
       */
      keyPair: WebCryptoKeyPair;
    }
  | {
      type: 'aws-kms-rsa';
      keyId: string;
      /** The ARN the key was registered with. */
      keyArn: string;
      /** Decrypts a wrap through KMS (or a local key, in tests). */
      unwrap: KmsUnwrapper;
    };

/**
 * A key the caller trusts as a recipient. A KMS key is trusted only together
 * with the ARN it was registered with.
 */
export type TrustedKey =
  | { kid: string; type: 'x25519' }
  | { kid: string; type: 'aws-kms-rsa'; keyArn: string };

export interface OpenOptions {
  kind: SealedKind;
  /** What the caller asked for (see `SealedKind`). */
  record: string;
  /** The caller's organization. */
  organizationId: string;
  /**
   * Every recipient must match one of these (the keys the caller pinned plus
   * any it trusts explicitly), by id, type and, for a KMS key, ARN, or
   * nothing is unwrapped.
   */
  trusted: ReadonlyArray<TrustedKey>;
  /**
   * Lowercase hex SHA-256 of the exact envelope text the caller expects,
   * compared before anything else. Pass it for `policy-checks`, `a2a-task`
   * and `a2a-message`, which have no keyed commitment: their store keeps
   * each object's hash beside it.
   */
  envelopeSha256?: string;
}

export interface OpenedRecord {
  header: SealedHeader;
  /** The plaintext, for every kind but `commitment-key`. */
  plaintext?: Uint8Array;
  /** The id of the key that opened it. */
  keyId: string;
  /**
   * True when HMAC(K_rc, committed) equals `messageHashHex`. For `archive`
   * and `commitment-key` only; the other kinds have no commitment, and this
   * throws.
   */
  commitmentMatches(committed: Uint8Array, messageHashHex: string): boolean;
}

interface ParsedWrap {
  kid: string;
  enc?: Uint8Array;
  ct: Uint8Array;
}

interface ParsedEnvelope {
  header: string;
  recipients: ParsedWrap[];
  ciphertext?: Uint8Array;
}

/** What `openWithMaster` hands its callback before `master` is cleared. */
export interface MasterContext {
  header: SealedHeader;
  headerText: string;
  keyId: string;
  master: Uint8Array;
}

/**
 * Open a v4 envelope with one of `keys`, tried in the caller's order. Strict:
 * a v2 or v3 envelope, an unknown suite or recipient type, a different
 * record, kind or organization, an untrusted recipient, or any
 * authentication failure is an error. Nothing falls back.
 */
export async function openArchiveV4(
  envelopeText: string,
  keys: ReadonlyArray<OpenKey>,
  options: OpenOptions,
): Promise<OpenedRecord> {
  return openWithMaster(envelopeText, keys, options);
}

/**
 * `openArchiveV4`, with `onMaster` called on the unwrapped master after the
 * key commitment and the payload have been checked, before master is
 * cleared. For the disclosure wrap only; the master never leaves this
 * package.
 */
export async function openWithMaster(
  envelopeText: string,
  keys: ReadonlyArray<OpenKey>,
  options: OpenOptions,
  onMaster?: (context: MasterContext) => Promise<void>,
): Promise<OpenedRecord> {
  if (options.envelopeSha256 !== undefined) {
    if (!SHA256_HEX.test(options.envelopeSha256)) {
      throw new SealedArchiveError(
        'invalid_input',
        'the expected envelope hash is not 64 lowercase hex characters',
      );
    }
    if (
      !constantTimeEqualString(
        envelopeSha256(envelopeText),
        options.envelopeSha256,
      )
    ) {
      throw new SealedArchiveError(
        'envelope_mismatch',
        'the object is not the one expected: its SHA-256 differs',
      );
    }
  }
  const envelope = parseEnvelope(envelopeText);
  const header = parseHeader(envelope.header);
  checkBinding(envelope, header, options);
  const trustedFor = checkRecipients(envelope, header, options.trusted);

  const aad = utf8(envelope.header);
  const candidates = keys.filter((k) =>
    header.recipients.some((r) => {
      if (r.kid !== k.keyId || r.type !== k.type) return false;
      return (
        r.type !== 'aws-kms-rsa' ||
        (k.type === 'aws-kms-rsa' &&
          k.keyArn === (trustedFor.get(r.kid) as { keyArn: string }).keyArn)
      );
    }),
  );
  if (candidates.length === 0) {
    throw new SealedArchiveError(
      'no_matching_key',
      'the record is not sealed to any of the supplied keys',
    );
  }

  // The keys in the caller's order. When a KMS key's holder can't unwrap
  // (the key is disabled, the reader role is refused, a counterparty's key
  // this caller can't reach), the next key is tried, and that first failure
  // is the answer only if none opens. An answer that is the wrong length or
  // made for another header, an X25519 wrap that doesn't open, and a key
  // commitment that doesn't match say the object itself is wrong: those are
  // final.
  let master: Uint8Array | undefined;
  let key: OpenKey | undefined;
  let holderError: SealedArchiveError | undefined;
  for (const candidate of candidates) {
    const wrap = envelope.recipients.find((r) => r.kid === candidate.keyId);
    if (!wrap) {
      throw new SealedArchiveError('recipient_mismatch', 'wrap not found');
    }
    if (candidate.type === 'aws-kms-rsa') {
      const result = await unwrapKms(
        candidate,
        (trustedFor.get(candidate.keyId) as { keyArn: string }).keyArn,
        wrap,
        aad,
      );
      if ('holderError' in result) {
        holderError ??= result.holderError;
        continue;
      }
      master = result.master;
    } else {
      master = await unwrapX25519(candidate, wrap, aad);
    }
    key = candidate;
    break;
  }
  if (!master || !key) {
    throw (
      holderError ??
      new SealedArchiveError(
        'no_matching_key',
        'the record is not sealed to any of the supplied keys',
      )
    );
  }
  try {
    const opened = finishOpen(envelope, header, master, key.keyId);
    if (onMaster) {
      await onMaster({
        header,
        headerText: envelope.header,
        keyId: key.keyId,
        master,
      });
    }
    return opened;
  } finally {
    master.fill(0);
  }
}

/** Kind, payload presence, record and organization. */
export function checkBinding(
  envelope: ParsedEnvelope,
  header: SealedHeader,
  options: { kind: SealedKind; record: string; organizationId?: string },
): void {
  if (header.kind !== options.kind) {
    throw new SealedArchiveError(
      'wrong_kind',
      `expected a ${options.kind} object, got ${header.kind}`,
    );
  }
  if (hasPayload(header.kind) && envelope.ciphertext === undefined) {
    throw new SealedArchiveError(
      'malformed',
      `a ${header.kind} object has no ciphertext`,
    );
  }
  if (!hasPayload(header.kind) && envelope.ciphertext !== undefined) {
    throw new SealedArchiveError(
      'malformed',
      'a commitment-key object carries a ciphertext',
    );
  }
  if (header.record !== options.record) {
    throw new SealedArchiveError(
      'wrong_record',
      'the object was sealed for a different record',
    );
  }
  if (
    options.organizationId !== undefined &&
    !header.organizations.includes(options.organizationId)
  ) {
    throw new SealedArchiveError(
      'wrong_organization',
      'the record was not sealed for this organization',
    );
  }
}

/**
 * The wraps match the header's recipients one for one, each in its type's
 * shape, and (unless `trusted` is null) every recipient is trusted. Returns
 * each trusted recipient's entry by key id.
 */
export function checkRecipients(
  envelope: ParsedEnvelope,
  header: SealedHeader,
  trusted: ReadonlyArray<TrustedKey> | null,
): Map<string, TrustedKey> {
  const headerKids = header.recipients.map((r) => r.kid);
  const wrapKids = envelope.recipients.map((r) => r.kid);
  if (
    new Set(headerKids).size !== headerKids.length ||
    new Set(wrapKids).size !== wrapKids.length ||
    headerKids.length !== wrapKids.length ||
    !headerKids.every((kid) => wrapKids.includes(kid))
  ) {
    throw new SealedArchiveError(
      'recipient_mismatch',
      'the recipients listed in the header and the wraps differ',
    );
  }
  for (const r of header.recipients) {
    const wrap = envelope.recipients.find((w) => w.kid === r.kid) as ParsedWrap;
    if ((r.type === 'x25519') !== (wrap.enc !== undefined)) {
      throw new SealedArchiveError(
        'malformed',
        `the wrap for ${r.kid} is not in the shape of an ${r.type} recipient`,
      );
    }
  }
  const found = new Map<string, TrustedKey>();
  if (trusted === null) return found;
  const untrusted: HeaderRecipient[] = [];
  for (const r of header.recipients) {
    const entry = trusted.find(
      (t) =>
        t.kid === r.kid &&
        t.type === r.type &&
        (r.type !== 'aws-kms-rsa' ||
          (t.type === 'aws-kms-rsa' && t.keyArn === r.keyArn)),
    );
    if (entry) found.set(r.kid, entry);
    else untrusted.push(r);
  }
  if (untrusted.length > 0) {
    throw new SealedArchiveError(
      'untrusted_recipient',
      `sealed to keys this caller doesn't trust: ${untrusted.map((r) => r.kid).join(', ')}`,
      { untrusted },
    );
  }
  return found;
}

async function unwrapX25519(
  key: Extract<OpenKey, { type: 'x25519' }>,
  wrap: ParsedWrap,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const suite = hpkeSuite();
  let recipientKey: Parameters<CipherSuite['open']>[0]['recipientKey'];
  if ('keyPair' in key) {
    // 'raw' exports an ArrayBuffer; Workers' types widen it to a JWK too.
    const raw = new Uint8Array(
      (await crypto.subtle.exportKey(
        'raw',
        key.keyPair.publicKey,
      )) as ArrayBuffer,
    );
    if (sealedKeyId(raw) !== key.keyId) {
      throw new SealedArchiveError(
        'invalid_input',
        'the supplied key pair does not have the id it was given',
      );
    }
    recipientKey = key.keyPair as unknown as typeof recipientKey;
  } else {
    if (sealedKeyId(x25519PublicKeyOf(key.privateKey)) !== key.keyId) {
      throw new SealedArchiveError(
        'invalid_input',
        'the supplied private key does not have the id it was given',
      );
    }
    recipientKey = await suite.kem.deserializePrivateKey(key.privateKey);
  }
  let master: Uint8Array;
  try {
    master = new Uint8Array(
      await suite.open(
        {
          recipientKey,
          enc: wrap.enc as Uint8Array,
          info: utf8(HPKE_INFO),
        },
        wrap.ct,
        aad,
      ),
    );
  } catch (cause) {
    throw new SealedArchiveError(
      'unwrap_failed',
      'the record key could not be unwrapped',
      { cause },
    );
  }
  if (master.length !== MASTER_LENGTH) {
    master.fill(0);
    throw new SealedArchiveError(
      'unwrap_failed',
      'unwrapped key is not 32 bytes',
    );
  }
  return master;
}

/**
 * Unwrap through the caller's KMS unwrapper, always with the registered ARN
 * (the trusted entry's, never one read from the record alone). The 64 bytes
 * must be `master ‖ SHA-256(header)`. A failure of the unwrapper itself (the
 * key couldn't be used) comes back as `holderError`, so the caller can try
 * another key; an answer that is wrong for this object throws.
 */
async function unwrapKms(
  key: Extract<OpenKey, { type: 'aws-kms-rsa' }>,
  registeredArn: string,
  wrap: ParsedWrap,
  aad: Uint8Array,
): Promise<{ master: Uint8Array } | { holderError: SealedArchiveError }> {
  let out: Uint8Array;
  try {
    out = await key.unwrap(registeredArn, Uint8Array.from(wrap.ct));
  } catch (cause) {
    const error = new SealedArchiveError(
      'unwrap_failed',
      'the record key could not be unwrapped through KMS',
      { cause },
    );
    // A wrong answer is final; a key that couldn't be used isn't.
    if (cause instanceof UnwrapWrongAnswerError) throw error;
    return { holderError: error };
  }
  if (
    !(out instanceof Uint8Array) ||
    out.length !== KMS_WRAP_PLAINTEXT_LENGTH
  ) {
    if (out instanceof Uint8Array) out.fill(0);
    throw new SealedArchiveError(
      'unwrap_failed',
      `the KMS unwrap did not return ${KMS_WRAP_PLAINTEXT_LENGTH} bytes`,
    );
  }
  try {
    if (!constantTimeEqualBytes(out.subarray(MASTER_LENGTH), sha256(aad))) {
      throw new SealedArchiveError(
        'wrap_header_mismatch',
        'the KMS wrap was made for another header',
      );
    }
    return { master: out.slice(0, MASTER_LENGTH) };
  } finally {
    out.fill(0);
  }
}

/**
 * Derive the record's keys from master, check the key commitment, and
 * decrypt the payload. The caller clears master.
 */
export function finishOpen(
  envelope: ParsedEnvelope,
  header: SealedHeader,
  master: Uint8Array,
  keyId: string,
): OpenedRecord {
  const derived = deriveKeys(master);
  if (
    !constantTimeEqualString(
      bytesToHex(derived.keyCommitment),
      header.keyCommitment,
    )
  ) {
    zeroKeys(derived);
    throw new SealedArchiveError(
      'key_commitment_mismatch',
      'the record key does not match the header',
    );
  }

  let plaintext: Uint8Array | undefined;
  if (hasPayload(header.kind)) {
    let padded: Uint8Array;
    try {
      padded = gcm(
        derived.aeadKey,
        decodeBase64Strict(header.nonce as string, NONCE_LENGTH),
        utf8(envelope.header),
      ).decrypt(envelope.ciphertext as Uint8Array);
    } catch {
      zeroKeys(derived);
      throw new SealedArchiveError(
        'decrypt_failed',
        'the record failed authentication',
      );
    }
    try {
      plaintext = unpad(padded);
    } catch (error) {
      zeroKeys(derived);
      throw error;
    } finally {
      padded.fill(0);
    }
  }

  const committing = hasRecordCommitment(header.kind);
  const recordCommitment = committing
    ? Uint8Array.from(derived.recordCommitment)
    : undefined;
  zeroKeys(derived);
  return {
    header,
    plaintext,
    keyId,
    commitmentMatches(committed, messageHashHex) {
      if (!recordCommitment) {
        throw new SealedArchiveError(
          'invalid_input',
          `a ${header.kind} object has no record commitment`,
        );
      }
      const expected = bytesToHex(hmac(sha256, recordCommitment, committed));
      return constantTimeEqualString(expected, messageHashHex.toLowerCase());
    },
  };
}

function malformed(message: string): never {
  throw new SealedArchiveError('malformed', message);
}

export function parseEnvelope(text: string): ParsedEnvelope {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SealedArchiveError('not_sealed', 'not a v4 sealed record');
  }
  if (!isPlainObject(raw) || raw.version !== SEALED_ARCHIVE_VERSION) {
    throw new SealedArchiveError('not_sealed', 'not a v4 sealed record');
  }
  const envelopeProblem = jsonShapeProblem(text);
  if (envelopeProblem) malformed(`envelope has ${envelopeProblem}`);
  const keysProblem = exactKeysProblem(
    raw,
    ['version', 'header', 'recipients'],
    ['ciphertext'],
  );
  if (keysProblem) malformed(`envelope: ${keysProblem}`);
  if (typeof raw.header !== 'string' || raw.header.length === 0) {
    malformed('header is not a string');
  }
  if (!Array.isArray(raw.recipients) || raw.recipients.length === 0) {
    malformed('no recipients');
  }
  if (raw.recipients.length > SEALED_ARCHIVE_MAX_RECIPIENTS) {
    malformed('too many recipients');
  }
  // Every wrap is decoded, not only the one this reader opens, so a record
  // one opener accepts the other doesn't refuse.
  const recipients = (raw.recipients as unknown[]).map((r): ParsedWrap => {
    if (!isPlainObject(r)) malformed('recipient is not an object');
    const rec = r as Record<string, unknown>;
    const problem = exactKeysProblem(rec, ['kid', 'ct'], ['enc']);
    if (problem) malformed(`recipient: ${problem}`);
    if (typeof rec.kid !== 'string' || !KEY_ID.test(rec.kid)) {
      malformed('recipient kid is not 64 hex characters');
    }
    if (rec.enc !== undefined) {
      return {
        kid: rec.kid as string,
        enc: decodeBase64Strict(rec.enc, X25519_KEY_LENGTH),
        ct: decodeBase64Strict(rec.ct, WRAPPED_MASTER_LENGTH),
      };
    }
    return {
      kid: rec.kid as string,
      ct: decodeBase64Strict(rec.ct, RSA_KMS_WRAP_LENGTH),
    };
  });
  const ciphertext =
    raw.ciphertext === undefined
      ? undefined
      : decodeBase64Strict(raw.ciphertext);
  if (ciphertext !== undefined && ciphertext.length < 16) {
    malformed('ciphertext shorter than its tag');
  }
  return { header: raw.header as string, recipients, ciphertext };
}

export function parseHeader(text: string): SealedHeader {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    malformed('header is not JSON');
  }
  if (!isPlainObject(raw)) malformed('header is not an object');
  const headerProblem = jsonShapeProblem(text);
  if (headerProblem) malformed(`header has ${headerProblem}`);
  const h = raw as Record<string, unknown>;
  const keysProblem = exactKeysProblem(
    h,
    [
      'format',
      'kind',
      'suite',
      'record',
      'organizations',
      'recipients',
      'keySets',
      'keyCommitment',
      'commitment',
      'sealedAt',
    ],
    ['nonce', 'padding'],
  );
  if (keysProblem) malformed(`header: ${keysProblem}`);
  const shape = headerShapeProblem(h);
  if (shape) malformed(`header: ${shape}`);
  if (h.format !== SEALED_ARCHIVE_FORMAT) {
    throw new SealedArchiveError('unsupported', 'unknown format');
  }
  if (!SEALED_KINDS.includes(h.kind as SealedKind)) {
    throw new SealedArchiveError('unsupported', 'unknown kind');
  }
  const kind = h.kind as SealedKind;
  const suite = h.suite as Record<string, unknown> | undefined;
  if (
    !isPlainObject(suite) ||
    Object.keys(suite).length !== 3 ||
    suite.kem !== SEALED_ARCHIVE_SUITE.kem ||
    suite.kdf !== SEALED_ARCHIVE_SUITE.kdf ||
    suite.aead !== SEALED_ARCHIVE_SUITE.aead
  ) {
    throw new SealedArchiveError('unsupported', 'unsupported HPKE suite');
  }
  if (h.commitment !== SEALED_ARCHIVE_COMMITMENT) {
    throw new SealedArchiveError('unsupported', 'unsupported commitment');
  }
  if (typeof h.record !== 'string' || h.record.length === 0) {
    malformed('record missing');
  }
  if (
    !Array.isArray(h.organizations) ||
    h.organizations.length === 0 ||
    !h.organizations.every((o) => typeof o === 'string' && o.length > 0)
  ) {
    malformed('organizations missing');
  }
  const organizations = h.organizations as string[];
  if (new Set(organizations).size !== organizations.length) {
    malformed('duplicate organization');
  }
  if (!Array.isArray(h.recipients) || h.recipients.length === 0) {
    malformed('header recipients missing');
  }
  if ((h.recipients as unknown[]).length > SEALED_ARCHIVE_MAX_RECIPIENTS) {
    malformed('too many recipients');
  }
  const recipients = (h.recipients as unknown[]).map((r): HeaderRecipient => {
    if (!isPlainObject(r)) malformed('header recipient is not an object');
    const rec = r as Record<string, unknown>;
    const problem = exactKeysProblem(rec, ['kid', 'org', 'type'], ['keyArn']);
    if (problem) malformed(`header recipient: ${problem}`);
    if (typeof rec.kid !== 'string' || !KEY_ID.test(rec.kid)) {
      malformed('header recipient kid is not 64 hex characters');
    }
    if (typeof rec.org !== 'string' || !organizations.includes(rec.org)) {
      malformed('header recipient names an unlisted organization');
    }
    if (!RECIPIENT_TYPES.includes(rec.type as RecipientType)) {
      throw new SealedArchiveError('unsupported', 'unknown recipient type');
    }
    if (rec.type === 'aws-kms-rsa') {
      if (typeof rec.keyArn !== 'string' || !isKmsKeyArnShape(rec.keyArn)) {
        malformed('an aws-kms-rsa recipient needs a full KMS key ARN');
      }
      return {
        kid: rec.kid as string,
        org: rec.org as string,
        type: 'aws-kms-rsa',
        keyArn: rec.keyArn as string,
      };
    }
    if (rec.keyArn !== undefined) {
      malformed('only an aws-kms-rsa recipient has a keyArn');
    }
    return { kid: rec.kid as string, org: rec.org as string, type: 'x25519' };
  });
  if (!Array.isArray(h.keySets)) malformed('keySets missing');
  const keySets = (h.keySets as unknown[]).map((k) => {
    if (!isPlainObject(k)) malformed('keySet is not an object');
    const rec = k as Record<string, unknown>;
    const problem = exactKeysProblem(rec, ['org', 'version'], []);
    if (problem) malformed(`keySet: ${problem}`);
    if (typeof rec.org !== 'string' || !Number.isSafeInteger(rec.version)) {
      malformed('keySet malformed');
    }
    return { org: rec.org as string, version: rec.version as number };
  });
  if (
    new Set(organizations).size !== organizations.length ||
    keySets.length !== organizations.length ||
    !organizations.every((org) => keySets.some((k) => k.org === org)) ||
    !organizations.every((org) => recipients.some((r) => r.org === org))
  ) {
    malformed('organizations, keySets and recipients disagree');
  }
  if (typeof h.keyCommitment !== 'string' || !KEY_ID.test(h.keyCommitment)) {
    malformed('keyCommitment is not 64 hex characters');
  }
  if (hasPayload(kind)) {
    if (typeof h.nonce !== 'string')
      malformed(`a ${kind} object needs a nonce`);
    decodeBase64Strict(h.nonce, NONCE_LENGTH);
    if (h.padding !== SEALED_ARCHIVE_PADDING) {
      throw new SealedArchiveError('unsupported', 'unsupported padding');
    }
  } else if (h.nonce !== undefined || h.padding !== undefined) {
    malformed('a commitment-key object has no nonce or padding');
  }
  if (typeof h.sealedAt !== 'string' || h.sealedAt.length === 0) {
    malformed('sealedAt missing');
  }

  return {
    format: h.format as string,
    kind,
    suite: { ...SEALED_ARCHIVE_SUITE },
    record: h.record as string,
    organizations: [...organizations],
    recipients,
    keySets,
    ...(typeof h.nonce === 'string'
      ? { nonce: h.nonce, padding: h.padding as string }
      : {}),
    keyCommitment: h.keyCommitment as string,
    commitment: h.commitment as string,
    sealedAt: h.sealedAt as string,
  };
}

const isString = (v: unknown) => typeof v === 'string';
const isNumber = (v: unknown) => typeof v === 'number';

/**
 * Every field name and JSON type in the header, nested objects included,
 * checked before any of its values: the Go opener decodes the header into
 * typed structs first, so a wrong name or type anywhere is `malformed` there
 * before an unknown format, kind or suite is `unsupported`.
 */
function headerShapeProblem(h: Record<string, unknown>): string | null {
  for (const f of [
    'format',
    'kind',
    'record',
    'keyCommitment',
    'commitment',
    'sealedAt',
  ]) {
    if (!isString(h[f])) return `${f} is not a string`;
  }
  for (const f of ['nonce', 'padding']) {
    if (h[f] !== undefined && !isString(h[f])) return `${f} is not a string`;
  }
  if (!isPlainObject(h.suite)) return 'suite is not an object';
  const suiteKeys = exactKeysProblem(h.suite, ['kem', 'kdf', 'aead'], []);
  if (suiteKeys) return `suite: ${suiteKeys}`;
  if (![h.suite.kem, h.suite.kdf, h.suite.aead].every(isNumber)) {
    return 'suite ids are not numbers';
  }
  if (!Array.isArray(h.organizations) || !h.organizations.every(isString)) {
    return 'organizations is not a list of strings';
  }
  if (!Array.isArray(h.recipients)) return 'recipients is not a list';
  for (const r of h.recipients as unknown[]) {
    if (!isPlainObject(r)) return 'a recipient is not an object';
    const p = exactKeysProblem(r, ['kid', 'org', 'type'], ['keyArn']);
    if (p) return `recipient: ${p}`;
    if (
      ![r.kid, r.org, r.type].every(isString) ||
      (r.keyArn !== undefined && !isString(r.keyArn))
    ) {
      return 'a recipient field is not a string';
    }
  }
  if (!Array.isArray(h.keySets)) return 'keySets is not a list';
  for (const k of h.keySets as unknown[]) {
    if (!isPlainObject(k)) return 'a keySet is not an object';
    const p = exactKeysProblem(k, ['org', 'version'], []);
    if (p) return `keySet: ${p}`;
    if (!isString(k.org) || !isNumber(k.version)) {
      return 'a keySet field has the wrong type';
    }
  }
  return null;
}

/** True when `text` parses as a v4 envelope's outer shape (version 4). */
export function isSealedEnvelopeText(text: string): boolean {
  try {
    const raw: unknown = JSON.parse(text);
    return isPlainObject(raw) && raw.version === SEALED_ARCHIVE_VERSION;
  } catch {
    return false;
  }
}

const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Canonical padded base64 only, and an exact length when one is given. */
export function decodeBase64Strict(
  value: unknown,
  length?: number,
): Uint8Array {
  if (typeof value !== 'string' || !BASE64.test(value)) {
    malformed('not canonical base64');
  }
  const bytes = base64ToBytes(value as string);
  if (bytesToBase64(bytes) !== value) malformed('not canonical base64');
  if (length !== undefined && bytes.length !== length) {
    malformed(`expected ${length} bytes, got ${bytes.length}`);
  }
  return bytes;
}

export type { ParsedEnvelope };
