// SPDX-License-Identifier: Apache-2.0

import type { AuditCommitment } from '@spellguard/amp';

import { hashPayload } from '../crypto/commitment';
import { generateMessageId } from './router';

/**
 * Build the audit commitment for one gateway leg (or one content leg).
 *
 * `content` is the flattened prompt (request leg) or completion (response leg)
 * — the SAME string handed to `evaluatePolicies` — and the hash is a real
 * SHA-256 of it, so anyone holding the message can verify the row. Two reasons
 * it must be the content and not a label:
 *
 *  - Management stores `message_hash` as BYTEA via `Buffer.from(hash, 'hex')`,
 *    and Node's hex decoder silently yields an EMPTY buffer for a non-hex
 *    string. The old `llm_req_<id>` literal wrote a zero-length hash on every
 *    gateway audit row (product-findings audit #544 §12b).
 *  - A digest over the leg name and a fresh message id would fix that symptom
 *    while committing to nothing — and a hex-shaped non-commitment is WORSE
 *    than a visible label, because nothing downstream can tell it apart from a
 *    real one. The sibling commitments in `app.ts` hash their content; so does
 *    this one.
 *
 * `/v1/content/evaluate` builds its commitments here too, and passes the
 * caller's request id as `correlationId` so the request and response legs of
 * one HTTP exchange share it.
 */
export function makeCommitment(
  agentId: string,
  content: string,
  correlationId?: string,
): AuditCommitment {
  return {
    messageId: generateMessageId(),
    hash: hashPayload(content),
    sender: agentId,
    recipient: agentId,
    timestamp: Date.now(),
    attestationLevel: 'bilateral',
    ...(correlationId ? { correlationId } : {}),
  };
}
