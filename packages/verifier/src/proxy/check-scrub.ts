// SPDX-License-Identifier: Apache-2.0

/**
 * Policy checks without their content, and row metadata without attachment
 * file names, for an audit row that must not carry what the checked message
 * said.
 *
 * An engine's detection message, its spans, a check's evidence and its
 * redacted content can all quote the content (a matched phrase, a URL, a
 * path, up to 2,000 characters of agent output), and the audit row is kept
 * in Spellguard's database and covered by its checkpoints. Two kinds of row
 * leave them out:
 *
 *   - every runtime-inspection (egress) row, whatever the organization
 *     (`scrubCheckForRow`, the rule `egress-inspect.ts` has always applied);
 *   - every row of a record any of whose parties is sealed, or of unknown
 *     seal state, the unsealed counterparty's row included
 *     (`scrubChecksForSealedRow`, applied by the reporter to every report;
 *     internal design notes, "Content outside the archive").
 *     Before that scrub the reporter seals the full checks of a sealed
 *     organization's row to that organization, so it can still read why; an
 *     unsealed counterparty has no keys, and its row says its checks were
 *     scrubbed (`checksStatus: scrubbed_counterparty`).
 *
 * What stays: which policy decided what (id, name, level, type, severity,
 * decision, response level, obligations, timing, retry), and each
 * detection's type and confidence.
 */

import type { PolicyCheckResult } from './policy-evaluator';

/** One check as a row that can't carry content keeps it. */
export function scrubCheckForRow(check: PolicyCheckResult): PolicyCheckResult {
  return {
    policyId: check.policyId,
    policyName: check.policyName,
    policyLevel: check.policyLevel,
    ...(check.policyType ? { policyType: check.policyType } : {}),
    ...(check.severity ? { severity: check.severity } : {}),
    decision: check.decision,
    responseLevel: check.responseLevel,
    detections: check.detections.map((d) => ({
      type: d.type,
      confidence: d.confidence,
      ...(d.advisory ? { advisory: true } : {}),
    })),
    obligations: check.obligations,
    durationMs: check.durationMs,
    ...(check.retryAfter !== undefined ? { retryAfter: check.retryAfter } : {}),
  };
}

/**
 * A sealed (or unknown) organization's row: `scrubCheckForRow`, keeping the
 * decision model's usage (its registry id and token counts), which is what
 * Management meters a check's model cost from and holds no content.
 */
export function scrubChecksForSealedRow(
  checks: readonly PolicyCheckResult[],
): PolicyCheckResult[] {
  return checks.map((check) => ({
    ...scrubCheckForRow(check),
    ...(check.usage ? { usage: check.usage } : {}),
  }));
}

const EXTENSION = /\.([A-Za-z0-9]{1,10})$/;

/** The lowercase extension of a file name, when it has a short one. */
function extensionOf(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  return EXTENSION.exec(name.trim())?.[1].toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What an attachment's audit record keeps without its file name. */
const ATTACHMENT_FIELDS = [
  'mediaType',
  'bytes',
  'pages',
  'status',
  'reading',
  'hiddenLayer',
  'chars',
  'truncated',
] as const;

/**
 * A row's metadata without attachment file names, for a record any of whose
 * parties is sealed or of unknown seal state: a file name can say what a
 * document is about. Each `attachments[]` record keeps its media type, size,
 * pages, status, reading and the name's extension, and drops the name and the
 * sentence that quotes it (`message`); each `pageImages[]` entry drops the
 * name. The count stays. The names stay inside the sealed record, and in the
 * session ledger's labels. Metadata with neither is returned as it is.
 */
export function withoutAttachmentNames(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const { attachments, pageImages } = metadata;
  if (!Array.isArray(attachments) && !Array.isArray(pageImages)) {
    return metadata;
  }
  return {
    ...metadata,
    ...(Array.isArray(attachments)
      ? {
          attachments: attachments.map((record) => {
            if (!isRecord(record)) return {};
            const extension = extensionOf(record.name);
            const kept: Record<string, unknown> = extension
              ? { extension }
              : {};
            for (const field of ATTACHMENT_FIELDS) {
              if (record[field] !== undefined) kept[field] = record[field];
            }
            return kept;
          }),
        }
      : {}),
    ...(Array.isArray(pageImages)
      ? {
          pageImages: pageImages.map((entry) => {
            if (!isRecord(entry)) return {};
            const { name: _name, ...rest } = entry;
            return rest;
          }),
        }
      : {}),
  };
}
