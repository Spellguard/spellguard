// SPDX-License-Identifier: Apache-2.0

import type { AuditCommitment } from '@spellguard/amp';

import { archiveLegContent, commitLegContent } from './archive-seal';
import { generateMessageId } from './router';

function legCommitment(
  agentId: string,
  correlationId?: string,
): AuditCommitment {
  return {
    messageId: generateMessageId(),
    hash: '',
    sender: agentId,
    recipient: agentId,
    timestamp: Date.now(),
    attestationLevel: 'bilateral',
    ...(correlationId ? { correlationId } : {}),
  };
}

/**
 * The audit commitment for one leg of a model call, with its content archived
 * as a message's is (`archiveLegContent`): the prompt outbound, the completion
 * inbound. The hash is `makeCommitment`'s.
 */
export function makeArchivedCommitment(
  agentId: string,
  content: string,
  direction: 'inbound' | 'outbound',
  correlationId?: string,
): AuditCommitment {
  const commitment = legCommitment(agentId, correlationId);
  archiveLegContent(commitment, agentId, content, direction);
  return commitment;
}

/**
 * Build the audit commitment for one gateway leg (or one content leg), for
 * content that is not archived: the row proves what was checked, and nothing
 * can show it again.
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
 *
 * For an agent whose organization is sealed (internal design notes)
 * the plain hash is replaced by a keyed per-record commitment, whose key is
 * sealed to the organization, so nobody holding the row can test a guess
 * about the prompt (`commitLegContent`).
 */
export function makeCommitment(
  agentId: string,
  content: string,
  correlationId?: string,
): AuditCommitment {
  const commitment = legCommitment(agentId, correlationId);
  commitLegContent(commitment, agentId, content);
  return commitment;
}
