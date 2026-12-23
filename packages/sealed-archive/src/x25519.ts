// SPDX-License-Identifier: Apache-2.0

/**
 * X25519 key files (internal design notes, "Key files
 * (X25519)"): key ids, the canonical and prime-order checks, the published
 * keys nobody may seal to, the PKCS #8 PEM form the CLI and `openssl genpkey
 * -algorithm X25519` write, and a non-extractable WebCrypto import.
 */

import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha256';
import { base64ToBytes, bytesToBase64 } from './base64';
import { bytesToHex, concatBytes, ownBuffer } from './bytes';

export const X25519_KEY_LENGTH = 32;

/** 2^255 - 19: a canonical X25519 u-coordinate is below it. */
const X25519_P = (1n << 255n) - 19n;

/** A key's id: lowercase hex SHA-256 of its raw 32-byte public key. */
export function sealedKeyId(publicKey: Uint8Array): string {
  return bytesToHex(sha256(publicKey));
}

function littleEndian(publicKey: Uint8Array): bigint {
  let u = 0n;
  for (let i = X25519_KEY_LENGTH - 1; i >= 0; i--) {
    u = (u << 8n) | BigInt(publicKey[i]);
  }
  return u;
}

/**
 * True when `publicKey` is a canonical X25519 encoding: 32 bytes, the top bit
 * clear, and u below 2^255 - 19. A non-canonical encoding names the same
 * point as a canonical one under a different key id, so it is refused.
 * Low-order points are refused separately, by the prime-order check.
 */
export function isCanonicalX25519PublicKey(publicKey: Uint8Array): boolean {
  if (publicKey.length !== X25519_KEY_LENGTH) return false;
  if ((publicKey[31] & 0x80) !== 0) return false;
  return littleEndian(publicKey) < X25519_P;
}

function modP(a: bigint): bigint {
  const r = a % X25519_P;
  return r < 0n ? r + X25519_P : r;
}

function invModP(a: bigint): bigint {
  // Fermat: a^(p-2) mod p.
  let result = 1n;
  let base = modP(a);
  let e = X25519_P - 2n;
  while (e > 0n) {
    if (e & 1n) result = modP(result * base);
    base = modP(base * base);
    e >>= 1n;
  }
  return result;
}

/**
 * True when `publicKey` is a canonical X25519 key in the prime-order subgroup:
 * on the curve (not the twist), not of small order, and with no torsion
 * component.
 *
 * Why the last part matters: X25519 clamps its scalar to a multiple of 8,
 * which cancels any small-order component, so a key K + T (T of order 2, 4 or
 * 8) agrees exactly like K. Without this check a torsion-shifted copy of a key
 * Spellguard holds passes an exact-match refusal list, yet Spellguard's private
 * key opens every record sealed to it. Every key a correct generator makes is
 * in this subgroup (the base point's), so honest keys always pass.
 *
 * Checked on the birationally equivalent Edwards curve: y = (u - 1) / (u + 1).
 * The sign of x doesn't matter, as P and -P are both in the subgroup or not.
 */
export function isPrimeOrderX25519PublicKey(publicKey: Uint8Array): boolean {
  if (!isCanonicalX25519PublicKey(publicKey)) return false;
  // The check costs a few milliseconds (a scalar multiplication by the group
  // order), and an organization's keys repeat on every record, so each
  // answer is kept. Bounded: a full cache is dropped, never trusted blindly.
  const cacheKey = bytesToHex(publicKey);
  const cached = primeOrderCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const result = computePrimeOrder(publicKey);
  if (primeOrderCache.size >= PRIME_ORDER_CACHE_LIMIT) primeOrderCache.clear();
  primeOrderCache.set(cacheKey, result);
  return result;
}

const PRIME_ORDER_CACHE_LIMIT = 4096;
const primeOrderCache = new Map<string, boolean>();

function computePrimeOrder(publicKey: Uint8Array): boolean {
  const u = littleEndian(publicKey);
  if (u === X25519_P - 1n) return false;
  const y = modP((u - 1n) * invModP(u + 1n));
  const encoded = new Uint8Array(32);
  let v = y;
  for (let i = 0; i < 32; i++) {
    encoded[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  try {
    // Throws for a y with no x on the curve: u was a point on the twist.
    const point = ed25519.Point.fromBytes(encoded);
    return !point.isSmallOrder() && point.isTorsionFree();
  } catch {
    return false;
  }
}

/**
 * Keys whose private halves are published, so anyone opens what is sealed to
 * them: the X25519 base point (the shared secret is `enc` itself), the RFC
 * 7748 and RFC 9180 test keys, and this repository's sealed-archive test
 * keys. The Go opener (`publishedKeys` in packages/audit-verify/go/sealed)
 * and Management refuse the same list; a test keeps them equal and derives
 * each entry from its published private key.
 */
export const PUBLISHED_X25519_KEYS: readonly string[] = [
  // The base point, u = 9.
  `09${'00'.repeat(31)}`,
  // RFC 7748 section 6.1: Alice's and Bob's public keys.
  '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
  'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
  // RFC 9180 A.1-style vector for this suite (packages/audit-verify/testdata).
  '430f4b9859665145a6b1ba274024487bd66f03a2dd577d7753c68d7d7d00c00c',
  '6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256',
  // packages/audit-verify/testdata/sealed-v4/vectors.json.
  '4f5698b26ae72aa5118d75a234c7af6500212af98ec57a4afaf39fa718c6fd1d',
  '1801571e6ef37cd82987cc7aa482a63c08c6818e7d5d8db8d32d4054cacd1d42',
  '7f3076bafcf3b815943043cc650d4a781432de53c5a5fb561db0049ce9352270',
  '8b0b096aa2b5ea3fab631bd81889ccafaf910c12fb05fa77a87bd527c821115d',
  // Its test support disclosure key.
  '3f8ba2a0a8f28f5986f9adb7a6c25b518954ba348b2909b8b6e620535266b375',
];

/** True for a key whose private half is published (raw bytes or hex). */
export function isPublishedX25519Key(publicKey: Uint8Array | string): boolean {
  const hex =
    typeof publicKey === 'string'
      ? publicKey.toLowerCase()
      : bytesToHex(publicKey);
  return PUBLISHED_X25519_KEYS.includes(hex);
}

// ── Key files ────────────────────────────────────────────────────────────────

/**
 * The DER prefix of a PKCS #8 v1 X25519 private key (RFC 8410): SEQUENCE,
 * version 0, AlgorithmIdentifier id-X25519, OCTET STRING { OCTET STRING (32) }.
 * `openssl genpkey -algorithm X25519` and Go's x509.MarshalPKCS8PrivateKey
 * both write exactly this followed by the 32-byte key.
 */
const PKCS8_X25519_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04,
  0x22, 0x04, 0x20,
]);

/** The raw private key wrapped as PKCS #8 DER. */
export function x25519PrivateKeyToPkcs8(privateKey: Uint8Array): Uint8Array {
  if (privateKey.length !== X25519_KEY_LENGTH) {
    throw new Error('an X25519 private key is 32 bytes');
  }
  return concatBytes(PKCS8_X25519_PREFIX, privateKey);
}

/** The PEM key file `spellguard audit seal keygen` writes. */
export function x25519PrivateKeyToPem(privateKey: Uint8Array): string {
  const b64 = bytesToBase64(x25519PrivateKeyToPkcs8(privateKey));
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

/**
 * The raw 32-byte private key from a PKCS #8 PEM X25519 key file: exactly one
 * `PRIVATE KEY` block holding the v1 form above. Anything else (another
 * algorithm, an encrypted key, a public key, raw hex) is refused, since a
 * public key read as a private key makes a key anyone can compute.
 */
export function x25519PrivateKeyFromPem(text: string): Uint8Array {
  const match =
    /^\s*-----BEGIN PRIVATE KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PRIVATE KEY-----\s*$/.exec(
      text,
    );
  if (!match) {
    throw new Error('not a PKCS #8 PEM private key (BEGIN PRIVATE KEY)');
  }
  let der: Uint8Array;
  try {
    der = base64ToBytes(match[1].replace(/\s+/g, ''));
  } catch {
    throw new Error('the PEM body is not base64');
  }
  if (
    der.length !== PKCS8_X25519_PREFIX.length + X25519_KEY_LENGTH ||
    !PKCS8_X25519_PREFIX.every((b, i) => der[i] === b)
  ) {
    throw new Error('not a PKCS #8 X25519 private key');
  }
  return der.slice(PKCS8_X25519_PREFIX.length);
}

/** The public key of a raw private key. */
export function x25519PublicKeyOf(privateKey: Uint8Array): Uint8Array {
  return x25519.getPublicKey(privateKey);
}

/** A fresh raw private key and its public key and id. */
export function generateX25519Key(): {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  keyId: string;
} {
  const privateKey = x25519.utils.randomSecretKey();
  const publicKey = x25519.getPublicKey(privateKey);
  return { privateKey, publicKey, keyId: sealedKeyId(publicKey) };
}

/** WebCrypto's key type, in Node, Workers and browsers alike. */
export type WebCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export interface WebCryptoKeyPair {
  publicKey: WebCryptoKey;
  privateKey: WebCryptoKey;
}

export interface X25519KeyPair {
  keyId: string;
  publicKey: Uint8Array;
  /** The private key is non-extractable: it can be used, never read back. */
  keyPair: WebCryptoKeyPair;
}

/**
 * Import a raw private key as a non-extractable WebCrypto X25519 key pair,
 * for opening with a key that page code can't read back
 * (internal design notes, "Unlocking in the browser" item 1).
 * The caller should zero `privateKey` afterwards.
 */
export async function importX25519KeyPair(
  privateKey: Uint8Array,
): Promise<X25519KeyPair> {
  const publicKey = x25519.getPublicKey(privateKey);
  const pkcs8 = ownBuffer(x25519PrivateKeyToPkcs8(privateKey));
  try {
    const [priv, pub] = await Promise.all([
      crypto.subtle.importKey('pkcs8', pkcs8, { name: 'X25519' }, false, [
        'deriveBits',
      ]),
      crypto.subtle.importKey(
        'raw',
        ownBuffer(publicKey),
        { name: 'X25519' },
        true,
        [],
      ),
    ]);
    return {
      keyId: sealedKeyId(publicKey),
      publicKey,
      keyPair: { publicKey: pub, privateKey: priv },
    };
  } finally {
    pkcs8.fill(0);
  }
}
