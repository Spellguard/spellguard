// SPDX-License-Identifier: Apache-2.0

/**
 * @spellguard/ctls/verdict - the agent side of signed verdicts: the client
 * MCP Guard and the SDK's tool wrappers ask the Verifier with, and the wire
 * format it checks. A subpath of its own, so an agent imports none of the
 * Verifier's server code.
 */

export {
  VERDICT_NONCE_HEADER,
  VERDICT_SIGNATURE_HEADER,
  newVerdictNonce,
} from './verdict-signature';

export {
  FRESH_TOKEN_MS,
  VerdictClient,
  VerdictRequestFailure,
  type VerdictRequestFailureKind,
  type VerdictSession,
  type VerdictSignatureFailure,
  type VerifierKey,
  answerDenies,
  checkVerdictSignature,
  isVerifierKey,
} from './verdict-client';
