// SPDX-License-Identifier: Apache-2.0

/**
 * The content a change to a file is measured against, from the shared edit
 * store: the lines that were already there, so they are not credited to the
 * change.
 *
 * A row's contents are the whole file, except an Edit reported without the
 * file's previous content, whose contents are only its strings (`fragment`).
 * A fragment said nothing about the rest of the file, so it was never a
 * baseline on its own: taking one as the file's content credited every other
 * line in the file to the next change (#2082). The baseline is the newest
 * full-content row, plus every line a fragment added since; with no
 * full-content row, the file's content at HEAD takes its place.
 */

import type { EditRecord } from './edit-store';

export interface BaselineOptions {
  /** A row that must not serve as a baseline (it may already hold the change). */
  exclude?: (row: EditRecord) => boolean;
  /** The file's content at HEAD, or null when HEAD has none. */
  headContent: () => string | null;
}

/** The baseline from a file's rows, NEWEST FIRST. */
export function baselineContent(
  rowsNewestFirst: EditRecord[],
  options: BaselineOptions,
): string {
  const fragments: string[] = [];
  for (const row of rowsNewestFirst) {
    if (options.exclude?.(row)) continue;
    // A row from an older build (no origin) may be an Edit's strings; taking
    // its lines as part of the baseline can only cost credit.
    if (row.fragment || !row.origin) {
      fragments.push(row.contentAfter);
      continue;
    }
    return [row.contentAfter, ...fragments].join('\n');
  }
  const head = options.headContent();
  return [...(head === null ? [] : [head]), ...fragments].join('\n');
}
