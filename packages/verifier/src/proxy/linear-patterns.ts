// SPDX-License-Identifier: Apache-2.0

/**
 * Builders for content-scanning regexes that stay linear on hostile input
 * (#1849).
 *
 * V8 matches by backtracking. A pattern such as `/\bDAN\b.*\bdo\s+anything/`
 * is retried from every "DAN", and each retry scans to the end of the line, so
 * a message of "DAN DAN DAN …" with no "do anything" costs quadratic time. Two
 * adjacent quantifiers that can match the same whitespace (`curl\s+.*`) do the
 * same from a single trigger. The Verifier runs these patterns synchronously
 * on every message, so one crafted message stalls it for every organization.
 *
 * Each builder takes the pieces of such a pattern and returns a regex that
 * matches the same texts but never retries a start that an earlier one
 * already covered. JavaScript has no atomic groups; `(?=(?<g>X))\k<g>` stands
 * in for one (a lookahead is atomic once it succeeds, and the backreference
 * then consumes what it matched).
 *
 * `tests/unit/verifier/linear-pattern-equivalence.test.ts` holds every
 * rewritten pattern to its original on random inputs, and
 * `tests/unit/verifier/builtin-pattern-linearity.test.ts` holds every pattern
 * under `proxy/` to linear growth.
 */

/** The characters `.` does not match without the `s` flag. */
const LINE_BREAKS = String.raw`\n\r\u2028\u2029`;

/** Wraps a regex source so a quantifier or a neighbour cannot split it. */
function group(source: string): string {
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') {
      i += 1;
    } else if (inClass) {
      if (ch === ']') inClass = false;
    } else if (ch === '[') {
      inClass = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
    } else if (ch === '|' && depth === 0) {
      return `(?:${source})`;
    }
  }
  return source;
}

/** The shared flags of the parts; they must agree, and `.` must stop at a line break. */
function sharedFlags(parts: RegExp[]): string {
  const flags = parts[0].flags;
  for (const part of parts) {
    if (part.flags !== flags) {
      throw new Error(`pattern parts disagree on flags: /${part.source}/`);
    }
  }
  if (/[gsy]/.test(flags)) {
    throw new Error(
      `flags ${flags} are not supported: \`.\` must stop at a line break`,
    );
  }
  return flags;
}

/**
 * Matches what `/first.*middle….*last/` matches: the terms in order on one
 * line (a term may itself span lines where the original's could).
 *
 * The original is retried from every occurrence of `first`. This one goes on
 * only from the first place on a line where a `first` ends: any later one on
 * the same line can only see less of the line, so it can only fail where the
 * earliest one failed. Each middle term is taken at its first occurrence after
 * the one before it, or failing that at its last occurrence on the line (the
 * only one that can run onto the next line), so a line is scanned a fixed
 * number of times.
 *
 * Exact for terms that cannot overlap an occurrence of themselves, which holds
 * for every keyword-like term the engines use. The equivalence test checks
 * each use against its original.
 */
export function inOrderOnLine(...terms: RegExp[]): RegExp {
  if (terms.length < 2)
    throw new Error('inOrderOnLine needs two or more terms');
  const flags = sharedFlags(terms);
  const [first, ...rest] = terms.map((term) => group(term.source));
  const last = rest.pop();
  // An earlier end of `first` on this line (some text, no line break, before
  // this end) means this occurrence was already covered.
  let source = `${first}(?<!(?<=${first})[^${LINE_BREAKS}]+?)`;
  rest.forEach((middle, i) => {
    source +=
      `(?:(?=(?<f${i}>.*?${middle}))\\k<f${i}>` +
      `|(?=(?<l${i}>.*${middle}))\\k<l${i}>)`;
  });
  return new RegExp(`${source}.*${last}`, flags);
}

/** Matches what any of the parts matches: `/a|b/` from `/a/` and `/b/`. */
export function anyOf(...parts: RegExp[]): RegExp {
  return new RegExp(
    parts.map((part) => part.source).join('|'),
    sharedFlags(parts),
  );
}

/**
 * Matches what `/trigger\s+.*rest/` matches, where `rest` starts with a
 * character that is not whitespace. Match positions and matched text are the
 * same as the original's, so `exec` spans do not move.
 *
 * The original backtracks `\s+` against `.*` over the whitespace after the
 * trigger, and is retried from every trigger on a line. This one takes the
 * whole run of whitespace at once (`rest` cannot start inside it), and skips a
 * trigger that follows an earlier trigger and its whitespace on the same line:
 * the earlier one scans everything the later one would. A trigger whose
 * whitespace runs onto the next line is never skipped, since it scans a line
 * the earlier one does not.
 */
export function afterSpaceOnLine(trigger: RegExp, rest: RegExp): RegExp {
  const flags = sharedFlags([trigger, rest]);
  const t = group(trigger.source);
  const skipCovered =
    `(?:(?<!${t}\\s.*?${t})` + `|(?=[^\\S${LINE_BREAKS}]*[${LINE_BREAKS}]))`;
  return new RegExp(
    `${t}(?=\\s)${skipCovered}(?=(?<w>\\s+))\\k<w>.*${group(rest.source)}`,
    flags,
  );
}
