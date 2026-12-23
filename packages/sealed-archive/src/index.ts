// SPDX-License-Identifier: Apache-2.0

/**
 * @spellguard/sealed-archive: the sealed audit archive format (v4), shared by
 * the Verifier (sealing), Management (sealing A2A content, key checks) and
 * the dashboard (keys, opening, disclosure). Browser-safe: it uses WebCrypto,
 * `@hpke/core` and `@noble/*`, and no Node built-ins.
 *
 * packages/audit-verify/SPEC.md, "Sealed archives", is the format (the
 * design: internal design notes).
 */

export {
  SEALED_ARCHIVE_COMMITMENT,
  SEALED_ARCHIVE_FORMAT,
  SEALED_ARCHIVE_MAX_RECIPIENTS,
  SEALED_ARCHIVE_PADDING,
  SEALED_ARCHIVE_SUITE,
  SEALED_ARCHIVE_VERSION,
  SEALED_KINDS,
  RECIPIENT_TYPES,
  type HeaderRecipient,
  type OpenKey,
  type OpenOptions,
  type OpenedRecord,
  type RecipientType,
  type SealDeterminism,
  type SealInput,
  type SealOutput,
  type SealRecipient,
  type SealedArchiveErrorCode,
  type SealedHeader,
  type SealedKind,
  type TrustedKey,
  SealedArchiveError,
  beginArchiveSeal,
  beginCommitmentKeySeal,
  envelopeSha256,
  hasPayload,
  hasRecordCommitment,
  isSealedEnvelopeText,
  openArchiveV4,
  padmeLength,
  sealArchiveV4,
} from './sealed-archive';

export {
  DISCLOSURE_INFO,
  DISCLOSURE_LABEL,
  type BuildDisclosureInput,
  type BuiltDisclosure,
  type Disclosure,
  type DisclosureDeterminism,
  type DisclosureWrap,
  buildDisclosureWrap,
  checkSupportKey,
  disclosureAad,
  disclosureObjectAad,
  newDisclosureId,
  validateDisclosure,
} from './disclosure';

export {
  PUBLISHED_X25519_KEYS,
  X25519_KEY_LENGTH,
  type WebCryptoKey,
  type WebCryptoKeyPair,
  type X25519KeyPair,
  generateX25519Key,
  importX25519KeyPair,
  isCanonicalX25519PublicKey,
  isPrimeOrderX25519PublicKey,
  isPublishedX25519Key,
  sealedKeyId,
  x25519PrivateKeyFromPem,
  x25519PrivateKeyToPem,
  x25519PrivateKeyToPkcs8,
  x25519PublicKeyOf,
} from './x25519';

export {
  PUBLISHED_RSA_KMS_KEY_IDS,
  RSA_KMS_EXPONENT,
  RSA_KMS_MODULUS_BITS,
  RSA_KMS_WRAP_LENGTH,
  type KmsUnwrapper,
  type RsaKmsKeyCheck,
  type RsaKmsKeyCode,
  UnwrapWrongAnswerError,
  checkRsaKmsRecipientKey,
  createLocalRsaUnwrapper,
  encodeRsaSpki,
  isPublishedRsaKmsKey,
  rsaKmsKeyId,
  rsaOaepSha256Encrypt,
  validateRsaKmsPublicKey,
} from './rsa';

export {
  AWS_COMMERCIAL_REGIONS,
  type AwsCommercialRegion,
  type IamRoleArn,
  type KmsKeyArn,
  type StsAssumedRoleArn,
  isAssumedRoleOf,
  isAwsCommercialRegion,
  isKmsKeyArnShape,
  kmsEndpointOrigin,
  kmsResponseKeyIdMatches,
  parseIamRoleArn,
  parseKmsKeyArn,
  parseStsAssumedRoleArn,
} from './aws';

export {
  base64ToBytes,
  bytesToBase64,
} from './base64';

export { SEALED_ARCHIVE_MAX_KEYS } from './limits';
