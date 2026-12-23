// SPDX-License-Identifier: Apache-2.0

/**
 * The strict JSON rules every v4 object follows (packages/audit-verify/SPEC.md,
 * "The object"). The Go opener refuses exactly the same.
 */

const PLAIN_INTEGER = /^(?:0|[1-9][0-9]*)$/;

/**
 * What is wrong with the shape of `text` (already valid JSON), or null:
 *   - an object repeats a key (`JSON.parse` keeps the last duplicate
 *     silently, and Go's decoder does too, so two readers could see
 *     different values);
 *   - a null anywhere (the format has none);
 *   - a number that isn't a plain non-negative integer up to 2^53 - 1 (no
 *     sign, fraction or exponent: `4.0` parses as 4 here and as a float in
 *     Go).
 */
export function jsonShapeProblem(text: string): string | null {
  const stack: Array<Set<string> | null> = [];
  let expectKey = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === 'n') return 'a null';
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      let j = i;
      while (j < text.length && /[-+0-9.eE]/.test(text[j])) j++;
      const token = text.slice(i, j);
      if (!PLAIN_INTEGER.test(token) || !Number.isSafeInteger(Number(token))) {
        return 'a number that is not a plain non-negative integer';
      }
      i = j;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') {
        j += text[j] === '\\' ? 2 : 1;
      }
      const top = stack[stack.length - 1];
      if (top && expectKey) {
        const key = JSON.parse(text.slice(i, j + 1)) as string;
        if (top.has(key)) return 'a duplicate field';
        top.add(key);
        expectKey = false;
      }
      i = j + 1;
      continue;
    }
    if (ch === '{') {
      stack.push(new Set());
      expectKey = true;
    } else if (ch === '[') {
      stack.push(null);
      expectKey = false;
    } else if (ch === '}' || ch === ']') {
      stack.pop();
      expectKey = false;
    } else if (ch === ',') {
      expectKey = stack[stack.length - 1] instanceof Set;
    }
    i++;
  }
  return null;
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The missing or unknown field, or null when `obj` has exactly these. */
export function exactKeysProblem(
  obj: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
): string | null {
  for (const key of required) {
    if (!(key in obj)) return `missing field ${key}`;
  }
  for (const key of Object.keys(obj)) {
    if (!required.includes(key) && !optional.includes(key)) {
      return `unknown field ${key}`;
    }
  }
  return null;
}
