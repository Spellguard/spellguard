// SPDX-License-Identifier: Apache-2.0

/**
 * AWS KMS archive keys: RSA public key checks and the RSA-OAEP wrap
 * (internal design notes, "AWS KMS keys" and "Typed recipients
 * and the KMS wrap").
 *
 * A KMS key is `RSA_4096`, used with `RSAES_OAEP_SHA_256` (OAEP, SHA-256,
 * MGF1-SHA-256, empty label). Its public key is a DER SubjectPublicKeyInfo,
 * accepted only in its exact canonical encoding, so one key has one id.
 * The wrap uses WebCrypto's RSA-OAEP, which every browser, Node and Workers
 * have; nothing here touches a private key except the test unwrapper.
 */

import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, concatBytes, ownBuffer } from './bytes';

export const RSA_KMS_MODULUS_BITS = 4096;
export const RSA_KMS_EXPONENT = 65537n;
/** The RSA-OAEP ciphertext of a 4096-bit key. */
export const RSA_KMS_WRAP_LENGTH = 512;

/** 1.2.840.113549.1.1.1, rsaEncryption. */
const RSA_ENCRYPTION_OID = Uint8Array.from([
  0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
]);

export type RsaKmsKeyCode =
  | 'malformed'
  | 'not_rsa'
  | 'wrong_modulus_size'
  | 'wrong_exponent'
  | 'non_canonical'
  | 'published_key';

export type RsaKmsKeyCheck =
  | { ok: true; kid: string; canonicalDer: Uint8Array }
  | { ok: false; code: RsaKmsKeyCode };

// ── DER ──────────────────────────────────────────────────────────────────────

interface Tlv {
  tag: number;
  contentStart: number;
  end: number;
}

class DerError extends Error {}

/**
 * Read one TLV at `at`, tolerating non-minimal lengths (the canonical
 * re-encoding catches those). Single-byte tags, definite lengths only.
 */
function readTlv(bytes: Uint8Array, at: number, limit: number): Tlv {
  if (at + 2 > limit) throw new DerError('truncated');
  const tag = bytes[at];
  if ((tag & 0x1f) === 0x1f) throw new DerError('multi-byte tag');
  const first = bytes[at + 1];
  let length: number;
  let contentStart: number;
  if (first < 0x80) {
    length = first;
    contentStart = at + 2;
  } else {
    const n = first & 0x7f;
    if (n === 0 || n > 4) throw new DerError('unsupported length');
    if (at + 2 + n > limit) throw new DerError('truncated');
    length = 0;
    for (let i = 0; i < n; i++) length = length * 256 + bytes[at + 2 + i];
    contentStart = at + 2 + n;
  }
  const end = contentStart + length;
  if (end > limit) throw new DerError('truncated');
  return { tag, contentStart, end };
}

function expectTag(tlv: Tlv, tag: number): void {
  if (tlv.tag !== tag) throw new DerError('unexpected tag');
}

function readUnsigned(bytes: Uint8Array, tlv: Tlv): bigint {
  expectTag(tlv, 0x02);
  if (tlv.end === tlv.contentStart) throw new DerError('empty integer');
  if ((bytes[tlv.contentStart] & 0x80) !== 0) {
    throw new DerError('negative integer');
  }
  let v = 0n;
  for (let i = tlv.contentStart; i < tlv.end; i++) {
    v = (v << 8n) | BigInt(bytes[i]);
  }
  return v;
}

function derLength(length: number): Uint8Array {
  if (length < 0x80) return Uint8Array.of(length);
  const out: number[] = [];
  for (let n = length; n > 0; n = Math.floor(n / 256)) out.unshift(n & 0xff);
  return Uint8Array.from([0x80 | out.length, ...out]);
}

function der(tag: number, content: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(tag), derLength(content.length), content);
}

function derUnsigned(value: bigint): Uint8Array {
  const out: number[] = [];
  for (let v = value; v > 0n; v >>= 8n) out.unshift(Number(v & 0xffn));
  if (out.length === 0 || out[0] & 0x80) out.unshift(0);
  return der(0x02, Uint8Array.from(out));
}

/** The canonical DER SubjectPublicKeyInfo of an RSA public key. */
export function encodeRsaSpki(modulus: bigint, exponent: bigint): Uint8Array {
  const algorithm = der(
    0x30,
    concatBytes(der(0x06, RSA_ENCRYPTION_OID), Uint8Array.of(0x05, 0x00)),
  );
  const rsaKey = der(
    0x30,
    concatBytes(derUnsigned(modulus), derUnsigned(exponent)),
  );
  return der(
    0x30,
    concatBytes(algorithm, der(0x03, concatBytes(Uint8Array.of(0), rsaKey))),
  );
}

interface ParsedRsaSpki {
  rsa: boolean;
  modulus: bigint;
  exponent: bigint;
}

function parseSpki(bytes: Uint8Array): ParsedRsaSpki {
  const outer = readTlv(bytes, 0, bytes.length);
  expectTag(outer, 0x30);
  if (outer.end !== bytes.length) throw new DerError('trailing data');
  const algorithm = readTlv(bytes, outer.contentStart, outer.end);
  expectTag(algorithm, 0x30);
  const oid = readTlv(bytes, algorithm.contentStart, algorithm.end);
  expectTag(oid, 0x06);
  const oidBytes = bytes.subarray(oid.contentStart, oid.end);
  const rsa =
    oidBytes.length === RSA_ENCRYPTION_OID.length &&
    RSA_ENCRYPTION_OID.every((b, i) => oidBytes[i] === b);
  if (!rsa) return { rsa: false, modulus: 0n, exponent: 0n };
  if (oid.end !== algorithm.end) {
    const params = readTlv(bytes, oid.end, algorithm.end);
    if (
      params.tag !== 0x05 ||
      params.end !== params.contentStart ||
      params.end !== algorithm.end
    ) {
      throw new DerError('rsaEncryption parameters are not NULL');
    }
  }
  const bitString = readTlv(bytes, algorithm.end, outer.end);
  expectTag(bitString, 0x03);
  if (bitString.end !== outer.end) throw new DerError('trailing data');
  if (
    bitString.end === bitString.contentStart ||
    bytes[bitString.contentStart] !== 0
  ) {
    throw new DerError('bit string has unused bits');
  }
  const rsaKey = readTlv(bytes, bitString.contentStart + 1, bitString.end);
  expectTag(rsaKey, 0x30);
  if (rsaKey.end !== bitString.end) throw new DerError('trailing data');
  const n = readTlv(bytes, rsaKey.contentStart, rsaKey.end);
  const e = readTlv(bytes, n.end, rsaKey.end);
  if (e.end !== rsaKey.end) throw new DerError('trailing data');
  return {
    rsa: true,
    modulus: readUnsigned(bytes, n),
    exponent: readUnsigned(bytes, e),
  };
}

function bitLength(v: bigint): number {
  return v === 0n ? 0 : v.toString(2).length;
}

/** The id of an RSA KMS key: lowercase hex SHA-256 of its canonical DER SPKI. */
export function rsaKmsKeyId(canonicalDer: Uint8Array): string {
  return bytesToHex(sha256(canonicalDer));
}

/**
 * Check an AWS KMS key's public key as `GetPublicKey` returns it: an
 * rsaEncryption SubjectPublicKeyInfo with a 4096-bit modulus and exponent
 * 65537, in its exact canonical DER encoding (re-encoded and compared byte
 * for byte, so one key has exactly one id). Checked in this order, each with
 * its own code; the Go opener (`ValidateRSAKMSPublicKey`) gives the same
 * codes. It doesn't refuse published keys: `checkRsaKmsRecipientKey` does.
 */
export function validateRsaKmsPublicKey(spkiDer: Uint8Array): RsaKmsKeyCheck {
  let parsed: ParsedRsaSpki;
  try {
    parsed = parseSpki(spkiDer);
  } catch {
    return { ok: false, code: 'malformed' };
  }
  if (!parsed.rsa) return { ok: false, code: 'not_rsa' };
  if (bitLength(parsed.modulus) !== RSA_KMS_MODULUS_BITS) {
    return { ok: false, code: 'wrong_modulus_size' };
  }
  if (parsed.exponent !== RSA_KMS_EXPONENT) {
    return { ok: false, code: 'wrong_exponent' };
  }
  const canonicalDer = encodeRsaSpki(parsed.modulus, parsed.exponent);
  if (
    canonicalDer.length !== spkiDer.length ||
    !canonicalDer.every((b, i) => spkiDer[i] === b)
  ) {
    return { ok: false, code: 'non_canonical' };
  }
  return { ok: true, kid: rsaKmsKeyId(canonicalDer), canonicalDer };
}

/**
 * Ids of RSA keys whose private halves are published: this repository's test
 * key (packages/audit-verify/testdata/sealed-v4/vectors.json, rsaKeys).
 * Management and the Verifier refuse them; the Go opener
 * (`publishedRSAKeys`) holds the same list, and a test derives each entry
 * from its private key.
 */
export const PUBLISHED_RSA_KMS_KEY_IDS: readonly string[] = [
  // packages/audit-verify/testdata/sealed-v4/vectors.json (rsaKeys).
  '610595a8b877dd06211ecf1251513cab03e1d8b278953dbec53fca5992672289',
  // vectors.json, rsaKeys[1]: a second KMS key, for records sealed to two.
  '6ff3b9146d33b50c3424b545e028d20f8fb6ce922d8a976ac11fd511ecf0f27b',
];

export function isPublishedRsaKmsKey(kid: string): boolean {
  return PUBLISHED_RSA_KMS_KEY_IDS.includes(kid.toLowerCase());
}

/**
 * The full check for a key someone means to seal to: `validateRsaKmsPublicKey`
 * and not a published key. What Management runs on registration and the
 * Verifier on every recipient.
 */
export function checkRsaKmsRecipientKey(spkiDer: Uint8Array): RsaKmsKeyCheck {
  const checked = validateRsaKmsPublicKey(spkiDer);
  if (checked.ok && isPublishedRsaKmsKey(checked.kid)) {
    return { ok: false, code: 'published_key' };
  }
  return checked;
}

// ── The wrap ─────────────────────────────────────────────────────────────────

const RSA_OAEP_SHA256 = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;

/** RSAES-OAEP-SHA-256 (MGF1-SHA-256, empty label) to a canonical SPKI. */
export async function rsaOaepSha256Encrypt(
  spkiDer: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'spki',
    ownBuffer(spkiDer),
    RSA_OAEP_SHA256,
    false,
    ['encrypt'],
  );
  const input = ownBuffer(plaintext);
  try {
    return new Uint8Array(
      await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, input),
    );
  } finally {
    input.fill(0);
  }
}

/**
 * Unwraps one `aws-kms-rsa` recipient: the key ARN to decrypt with and the
 * 512-byte wrap in, the 64-byte plaintext out. In production this calls
 * `kms:Decrypt` with `RSAES_OAEP_SHA_256` and checks the response's `KeyId`
 * is the ARN (`kmsResponseKeyIdMatches`); tests use `createLocalRsaUnwrapper`.
 */
export type KmsUnwrapper = (
  keyArn: string,
  wrap: Uint8Array,
) => Promise<Uint8Array>;

/**
 * What a `KmsUnwrapper` throws when the key holder answered, but the answer
 * is wrong for this record: it refused the wrap as not made for its key
 * (KMS's `InvalidCiphertextException`), answered for another key ARN, or
 * answered with the wrong length. The opener stops at it instead of trying
 * the record's next key, so another key opening the record never hides a
 * tampered or misdirected answer. Throw anything else when the key couldn't
 * be used (disabled, access denied, throttled, expired credentials): the
 * next key is tried.
 */
export class UnwrapWrongAnswerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options?.cause === undefined ? undefined : options);
    this.name = 'UnwrapWrongAnswerError';
  }
}

/**
 * An unwrapper that stands in for KMS in tests: it decrypts with a local RSA
 * private key (PKCS #8 DER), and, like KMS, only for the one key ARN it was
 * given.
 */
export async function createLocalRsaUnwrapper(
  privateKeyPkcs8: Uint8Array,
  keyArn: string,
): Promise<KmsUnwrapper> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    ownBuffer(privateKeyPkcs8),
    RSA_OAEP_SHA256,
    false,
    ['decrypt'],
  );
  return async (arn, wrap) => {
    if (arn !== keyArn) throw new Error(`no access to ${arn}`);
    try {
      return new Uint8Array(
        await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, key, ownBuffer(wrap)),
      );
    } catch (cause) {
      // As KMS's InvalidCiphertextException: not a wrap for this key.
      throw new UnwrapWrongAnswerError(`the wrap was not made for ${arn}`, {
        cause,
      });
    }
  };
}
