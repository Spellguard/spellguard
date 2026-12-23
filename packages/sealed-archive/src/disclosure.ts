// SPDX-License-Identifier: Apache-2.0

/**
 * Per-record disclosure to support (internal design notes,
 * "The disclosure wrap"; packages/audit-verify/SPEC.md, "Disclosure to
 * support"). A byte-for-byte port of the Go opener's `Disclose`: an owner
 * opens one record exactly as `openArchiveV4` does and re-wraps that record's
 * `master`, and only it, to Spellguard support's X25519 key, bound by a
 * framed AAD to the organization, the row, the disclosure, the exact
 * envelope, the owner's key, the support key and the expiry. The master
 * comes from either kind of recipient (a key file or a KMS key) and never
 * leaves this package.
 *
 * A disclosure can also cover the row's `policy-checks` object: a second
 * wrap of that object's own master, under the same fields plus the object's
 * kind and its envelope's SHA-256, so it can't be moved to another object.
 * A record-only disclosure is exactly what it was before.
 */

import { bytesToBase64 } from './base64';
import { bytesToHex, concatBytes, randomBytes, utf8 } from './bytes';
import {
  type OpenKey,
  type OpenOptions,
  type OpenedRecord,
  SealedArchiveError,
  type SealedKind,
  envelopeSha256,
  hpkeSuite,
  openWithMaster,
} from './sealed-archive';
import {
  X25519_KEY_LENGTH,
  isPrimeOrderX25519PublicKey,
  isPublishedX25519Key,
  sealedKeyId,
} from './x25519';

export const DISCLOSURE_INFO = 'spellguard-archive-v4 disclosure';
export const DISCLOSURE_LABEL = 'spellguard-disclosure-v1';

/** What a disclosure wrap is bound to. Every field is in the AAD. */
export interface Disclosure {
  organizationId: string;
  /** The audit log row's id, as the server returned it. */
  logId: string;
  disclosureId: string;
  /** Lowercase hex SHA-256 of the record's exact envelope text. */
  envelopeSha256: string;
  /** The id of the owner's key that opened the record. */
  ownerKeyId: string;
  supportKeyId: string;
  /** RFC 3339, UTC, milliseconds: `2027-01-01T00:00:00.000Z`. */
  expiresAt: string;
  /**
   * Lowercase hex SHA-256 of the row's policy-checks object, when the
   * disclosure covers it too.
   */
  checksEnvelopeSha256?: string;
}

/** The sealed master: base64 of HPKE's `enc` (32 bytes) and `ct` (48). */
export interface DisclosureWrap {
  enc: string;
  ct: string;
}

const CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const EXPIRY = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function frame(value: string): Uint8Array {
  const bytes = utf8(value);
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length, false);
  out.set(bytes, 4);
  return out;
}

const recordFields = (d: Disclosure) => [
  DISCLOSURE_LABEL,
  d.organizationId,
  d.logId,
  d.disclosureId,
  d.envelopeSha256,
  d.ownerKeyId,
  d.supportKeyId,
  d.expiresAt,
];

/** The record wrap's AAD: each field framed with its 4-byte length. */
export function disclosureAad(d: Disclosure): Uint8Array {
  return concatBytes(...recordFields(d).map(frame));
}

/**
 * A further object's wrap AAD: the record wrap's fields, then the object's
 * kind and the SHA-256 of its envelope.
 */
export function disclosureObjectAad(
  d: Disclosure,
  kind: SealedKind,
  objectEnvelopeSha256: string,
): Uint8Array {
  return concatBytes(
    ...[...recordFields(d), kind, objectEnvelopeSha256].map(frame),
  );
}

function bad(message: string): never {
  throw new SealedArchiveError('disclosure_malformed', message);
}

/** Every field in its canonical form, so one disclosure is one AAD. */
export function validateDisclosure(d: Disclosure): void {
  if (
    typeof d.organizationId !== 'string' ||
    d.organizationId.length === 0 ||
    d.organizationId.trim() !== d.organizationId
  ) {
    bad('organization id missing');
  }
  if (!CANONICAL_UUID.test(d.logId)) {
    bad('log id is not a lowercase canonical UUID');
  }
  if (!CANONICAL_UUID.test(d.disclosureId)) {
    bad('disclosure id is not a lowercase canonical UUID');
  }
  if (!HEX64.test(d.envelopeSha256)) {
    bad('envelope hash is not 64 lowercase hex characters');
  }
  if (!HEX64.test(d.ownerKeyId)) {
    bad('owner key id is not 64 lowercase hex characters');
  }
  if (!HEX64.test(d.supportKeyId)) {
    bad('support key id is not 64 lowercase hex characters');
  }
  if (
    d.checksEnvelopeSha256 !== undefined &&
    !HEX64.test(d.checksEnvelopeSha256)
  ) {
    bad('checks envelope hash is not 64 lowercase hex characters');
  }
  const t = new Date(d.expiresAt);
  if (
    !EXPIRY.test(d.expiresAt) ||
    Number.isNaN(t.getTime()) ||
    t.toISOString() !== d.expiresAt
  ) {
    bad('expiry is not RFC 3339 UTC with milliseconds');
  }
}

/**
 * A support public key served for `keyId`: 32 bytes hashing to the id,
 * canonical, in the prime-order subgroup, and not a published key.
 */
export function checkSupportKey(
  publicKey: Uint8Array,
  keyId: string,
  options?: { allowPublished?: boolean },
): void {
  if (
    publicKey.length !== X25519_KEY_LENGTH ||
    sealedKeyId(publicKey) !== keyId
  ) {
    throw new SealedArchiveError(
      'bad_support_key',
      'the support key does not match its id',
    );
  }
  if (!isPrimeOrderX25519PublicKey(publicKey)) {
    throw new SealedArchiveError(
      'bad_support_key',
      'the support key is not a canonical X25519 key in the prime-order subgroup',
    );
  }
  if (!options?.allowPublished && isPublishedX25519Key(publicKey)) {
    throw new SealedArchiveError(
      'bad_support_key',
      'the support key is a published key',
    );
  }
}

/** A fresh lowercase canonical UUID (version 4). */
export function newDisclosureId(): string {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = bytesToHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface BuildDisclosureInput {
  /** The record's exact envelope text. */
  envelope: string;
  /** The owner's keys, as for `openArchiveV4`. */
  keys: ReadonlyArray<OpenKey>;
  /** As for `openArchiveV4`; `kind` must be `archive`. */
  options: OpenOptions;
  /**
   * The row's policy-checks object, to disclose with the record: its exact
   * envelope text, its `record` (the row's id), and the SHA-256 its store
   * keeps, when there is one.
   */
  checks?: { envelope: string; record: string; envelopeSha256?: string };
  supportPublicKey: Uint8Array;
  /** The disclosure's fields; the hashes and owner key id are filled in. */
  disclosure: Omit<
    Disclosure,
    'envelopeSha256' | 'ownerKeyId' | 'checksEnvelopeSha256'
  >;
}

export interface BuiltDisclosure {
  /** The completed disclosure, every field as bound in the AADs. */
  disclosure: Disclosure;
  wrap: DisclosureWrap;
  /** The policy-checks object's wrap, when `checks` was given. */
  checksWrap?: DisclosureWrap;
  /** The opened record, for the owner to review before sending anything. */
  opened: OpenedRecord;
  openedChecks?: OpenedRecord;
}

/** Fixed HPKE ephemeral IKMs, for known-answer vectors only. */
export interface DisclosureDeterminism {
  ekm: Uint8Array;
  checksEkm?: Uint8Array;
  /**
   * The vectors' support key is published (it opens only them), so the
   * published-key refusal is lifted for them, and only through this.
   */
  allowPublishedSupportKey?: true;
}

async function sealToSupport(
  supportPublicKey: Uint8Array,
  master: Uint8Array,
  aad: Uint8Array,
  ekm: Uint8Array | undefined,
): Promise<DisclosureWrap> {
  const suite = hpkeSuite();
  const sealed = await suite.seal(
    {
      recipientPublicKey:
        await suite.kem.deserializePublicKey(supportPublicKey),
      info: utf8(DISCLOSURE_INFO),
      ...(ekm ? { ekm } : {}),
    },
    master,
    aad,
  );
  return {
    enc: bytesToBase64(new Uint8Array(sealed.enc)),
    ct: bytesToBase64(new Uint8Array(sealed.ct)),
  };
}

/**
 * Open a record as `openArchiveV4` does and wrap its master to the support
 * key (the CLI's `Disclose`), and its policy-checks object's master too when
 * given. Refuses anything but an archive sealed for the disclosing
 * organization alone, and a checks object that isn't a `policy-checks`
 * object for that organization alone that the same owner key opens.
 */
export async function buildDisclosureWrap(
  input: BuildDisclosureInput,
  determinism?: DisclosureDeterminism,
): Promise<BuiltDisclosure> {
  const { options, supportPublicKey } = input;
  if (options.kind !== 'archive') {
    throw new SealedArchiveError(
      'not_disclosable',
      'only an archived message can be disclosed',
    );
  }
  if (input.disclosure.organizationId !== options.organizationId) {
    bad('the disclosure names another organization');
  }
  checkSupportKey(supportPublicKey, input.disclosure.supportKeyId, {
    allowPublished: determinism?.allowPublishedSupportKey === true,
  });

  let disclosure: Disclosure | undefined;
  let wrap: DisclosureWrap | undefined;
  const opened = await openWithMaster(
    input.envelope,
    input.keys,
    options,
    async ({ header, keyId, master }) => {
      if (
        header.organizations.length !== 1 ||
        header.organizations[0] !== options.organizationId
      ) {
        throw new SealedArchiveError(
          'not_disclosable',
          "a record sealed for more than one organization can't be disclosed",
        );
      }
      const d: Disclosure = {
        ...input.disclosure,
        envelopeSha256: envelopeSha256(input.envelope),
        ownerKeyId: keyId,
      };
      validateDisclosure(d);
      wrap = await sealToSupport(
        supportPublicKey,
        master,
        disclosureAad(d),
        determinism?.ekm,
      );
      disclosure = d;
    },
  );
  if (!disclosure || !wrap) throw new Error('unreachable');

  if (!input.checks) return { disclosure, wrap, opened };
  if (
    input.checks.record.length === 0 ||
    input.checks.record.toLowerCase() !== disclosure.logId.toLowerCase()
  ) {
    throw new SealedArchiveError(
      'wrong_record',
      'the policy checks are for another record',
    );
  }

  const ownerKeyId = disclosure.ownerKeyId;
  const checksHash = envelopeSha256(input.checks.envelope);
  const withChecks: Disclosure = {
    ...disclosure,
    checksEnvelopeSha256: checksHash,
  };
  let checksWrap: DisclosureWrap | undefined;
  const openedChecks = await openWithMaster(
    input.checks.envelope,
    input.keys.filter((k) => k.keyId === ownerKeyId),
    {
      kind: 'policy-checks',
      record: input.checks.record,
      organizationId: options.organizationId,
      trusted: options.trusted,
      ...(input.checks.envelopeSha256 !== undefined
        ? { envelopeSha256: input.checks.envelopeSha256 }
        : {}),
    },
    async ({ header, master }) => {
      if (
        header.organizations.length !== 1 ||
        header.organizations[0] !== options.organizationId
      ) {
        throw new SealedArchiveError(
          'not_disclosable',
          'the policy checks are not sealed for the disclosing organization alone',
        );
      }
      validateDisclosure(withChecks);
      checksWrap = await sealToSupport(
        supportPublicKey,
        master,
        disclosureObjectAad(withChecks, 'policy-checks', checksHash),
        determinism?.checksEkm,
      );
    },
  );
  if (!checksWrap) throw new Error('unreachable');
  return {
    disclosure: withChecks,
    wrap,
    checksWrap,
    opened,
    openedChecks,
  };
}
