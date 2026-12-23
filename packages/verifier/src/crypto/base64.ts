// SPDX-License-Identifier: Apache-2.0

/**
 * The payload base64 helpers live in `@spellguard/sealed-archive`, which the
 * sealed archive format shares with the dashboard. This keeps the Verifier's
 * import path (`@spellguard/verifier/crypto/base64`) for its other users.
 */
export {
  base64ToBytes,
  base64ToBytesJs,
  bytesToBase64,
  bytesToBase64Js,
} from '@spellguard/sealed-archive/base64';
