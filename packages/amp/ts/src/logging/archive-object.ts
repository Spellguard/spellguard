// SPDX-License-Identifier: Apache-2.0

/**
 * @spellguard/amp - Archive objects
 *
 * The object an archive backend stores for one message, and the key it is
 * stored under. Every backend that writes to an object store builds it here,
 * so S3 and a Cloudflare R2 binding hold the same bytes under the same key,
 * and Management reads either one the same way (it builds the key
 * `spellguard/archive/<archive ref>.json` and peels this wrapper off).
 */

import type {
  ArchiveBackend,
  ArchiveOptions,
  ArchivePayload,
  AuditCommitment,
  SealedObjectPayload,
  SecureMessage,
} from '../types';
import { forgetArchiveDigest, recordArchiveDigest } from './archive-digests';

/** One message's archive object: its key and its JSON body. */
export interface ArchiveObject {
  archiveId: string;
  body: string;
}

/**
 * The key and body for one message. With an encrypted envelope the key does
 * not name the sender or recipient; without one (legacy) the whole message
 * and commitment are stored.
 */
export function buildArchiveObject(
  message: SecureMessage,
  commitment: AuditCommitment,
  options?: ArchiveOptions,
): ArchiveObject {
  const archiveId = options?.encryptedEnvelope
    ? `spellguard/archive/${message.id}.json`
    : `spellguard/${commitment.sender}/${commitment.recipient}/${message.id}.json`;

  const payload = options?.encryptedEnvelope
    ? {
        messageId: message.id,
        encryptedEnvelope: options.encryptedEnvelope,
        commitment: {
          hash: commitment.hash,
          attestationLevel: commitment.attestationLevel,
        },
        archivedAt: new Date().toISOString(),
      }
    : {
        message,
        commitment,
        archivedAt: new Date().toISOString(),
      };

  return { archiveId, body: JSON.stringify(payload) };
}

/**
 * An archive ref a sealed object may be stored under: a plain id, never a
 * path, so the writer, Management's reader and retention's deletion all name
 * the same key (Management's `SEALED_CHECKS_REF`).
 */
export const SEALED_OBJECT_REF = /^[A-Za-z0-9._:-]{1,255}$/;

/**
 * The key and body of a sealed object: stored under its archive ref at the
 * key a record with that ref has, wrapped like an enveloped record but with
 * no commitment. Throws for a ref that isn't a plain id.
 */
export function buildSealedObject(
  ref: string,
  payload: Omit<SealedObjectPayload, 'archivedAt'> & { archivedAt?: string },
): ArchiveObject {
  if (!SEALED_OBJECT_REF.test(ref)) {
    throw new Error('a sealed object ref must be a plain id');
  }
  const body: SealedObjectPayload = {
    messageId: payload.messageId,
    encryptedEnvelope: payload.encryptedEnvelope,
    archivedAt: payload.archivedAt ?? new Date().toISOString(),
  };
  return {
    archiveId: `spellguard/archive/${ref}.json`,
    body: JSON.stringify(body),
  };
}

/**
 * What a stored archive object holds: the payload with its encrypted
 * envelope, or (legacy) the message itself.
 */
export function readArchiveObject(
  data: unknown,
): ArchivePayload | SecureMessage {
  if (
    typeof data === 'object' &&
    data !== null &&
    'encryptedEnvelope' in data
  ) {
    return data as ArchivePayload;
  }
  return (data as { message: SecureMessage }).message;
}

/**
 * An object store an archive backend can write to: a key and a JSON body in,
 * the parsed JSON (or null when absent) out. A platform binding (such as a
 * Cloudflare R2 bucket) adapts to this in a few lines.
 */
export interface ArchiveObjectStore {
  put(key: string, body: string): Promise<void>;
  get(key: string): Promise<unknown | null>;
}

/**
 * An archive backend over an object store. It stores the same object the S3
 * backend does, and keeps the same digest rule: the SHA-256 of the body is
 * recorded before the upload and forgotten if the upload fails
 * (archive-digests.ts). Without a store it archives nothing and reports
 * itself disconnected, as the S3 backend does without a bucket.
 */
export function objectStoreArchiveBackend(
  name: string,
  store: ArchiveObjectStore | undefined,
): ArchiveBackend {
  return {
    name,

    async init(): Promise<void> {
      if (!store) {
        console.warn(
          `[AMP/${name}] No object store bound. Archiving disabled.`,
        );
      }
    },

    async archive(
      message: SecureMessage,
      commitment: AuditCommitment,
      options?: ArchiveOptions,
    ): Promise<string | null> {
      if (!store) {
        console.warn(`[AMP/${name}] Not connected, skipping archive`);
        return null;
      }
      const { archiveId, body } = buildArchiveObject(
        message,
        commitment,
        options,
      );
      if (options?.encryptedEnvelope) recordArchiveDigest(message.id, body);
      try {
        await store.put(archiveId, body);
        console.log(
          `[AMP/${name}] Archived message: ${commitment.hash} -> ${archiveId}`,
        );
        return archiveId;
      } catch (error) {
        console.error(`[AMP/${name}] Error archiving message: ${error}`);
        forgetArchiveDigest(message.id);
        return null;
      }
    },

    async archiveSealedObject(
      ref: string,
      payload: SealedObjectPayload,
    ): Promise<string | null> {
      if (!store) {
        console.warn(`[AMP/${name}] Not connected, skipping sealed object`);
        return null;
      }
      try {
        const { archiveId, body } = buildSealedObject(ref, payload);
        await store.put(archiveId, body);
        return ref;
      } catch (error) {
        console.error(`[AMP/${name}] Error storing a sealed object: ${error}`);
        return null;
      }
    },

    async retrieve(
      archiveId: string,
    ): Promise<ArchivePayload | SecureMessage | null> {
      if (!store) return null;
      try {
        const data = await store.get(archiveId);
        return data == null ? null : readArchiveObject(data);
      } catch (error) {
        console.error(`[AMP/${name}] Error retrieving message: ${error}`);
        return null;
      }
    },

    isConnected(): boolean {
      return store !== undefined;
    },
  };
}
