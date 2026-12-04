// SPDX-License-Identifier: Apache-2.0
/**
 * CLL checkpoints (../../SPEC.md, "CLL checkpoints" and "3b. Check the CLL
 * checkpoints").
 *
 * A CLL checkpoint is read and its signature checked by Action State Group's
 * reference library for draft-mih-scitt-checkpointed-local-log, and the MMR
 * the audit checker rebuilds from the stream's leaves is the library's too, so
 * a root that matches here matches for any CLL verifier.
 */

import {
  MmrTree,
  checkpointMetadata,
  verifyCheckpoint,
} from '@action-state-group/cll';

/**
 * What every CLL log id of a stream begins with. A segment's log id adds the
 * seq of its first records checkpoint, as 12 digits.
 */
export function cllLogIdPrefix(generation: string, stream: string): string {
  return `spellguard.audit/${generation}/${stream}/`;
}

/** Where a stream's CLL checkpoints are stored. */
export function cllPrefix(generation: string, stream: string): string {
  return `audit-checkpoints/cll/${generation}/${stream}/`;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  }
  return out;
}

export interface CllCheckpoint {
  logId: string;
  /** The MMR size the checkpoint commits to. */
  size: bigint;
  /** Its MMR root, lowercase hex. */
  root: string;
  previousSize: bigint;
  previousRoot: string;
  /** The signer's 32-byte Ed25519 public key, lowercase hex. */
  keyHex: string;
}

/**
 * A CLL checkpoint's contents, after the library verifies it in full
 * (structure, consistency proof and Ed25519 signature under its own key); a
 * string says why it is not a valid one.
 */
export async function readCllCheckpoint(
  bytes: Uint8Array,
): Promise<CllCheckpoint | string> {
  let valid: boolean;
  try {
    valid = await verifyCheckpoint(bytes);
  } catch {
    valid = false;
  }
  if (!valid) return 'it does not verify as a CLL checkpoint';
  const metadata = await checkpointMetadata(bytes);
  if (!metadata) return 'it does not verify as a CLL checkpoint';
  return {
    logId: metadata.logId,
    size: metadata.size,
    root: metadata.root,
    previousSize: metadata.previousSize,
    previousRoot: metadata.previousRoot,
    keyHex: metadata.keyId.toLowerCase(),
  };
}

/** The MMR over a stream's record SHA-256s, built as a CLL log builds it. */
export class LeafMmr {
  private readonly tree = new MmrTree();

  /** Appends one leaf: a record's SHA-256 as 64 hex characters. */
  async append(sha256Hex: string): Promise<void> {
    await this.tree.append(fromHex(sha256Hex));
  }

  get size(): bigint {
    return this.tree.size;
  }

  async root(): Promise<string> {
    return toHex(await this.tree.root());
  }
}
