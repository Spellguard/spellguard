// SPDX-License-Identifier: Apache-2.0

/**
 * The destination-bound request signature's canonical authority (contract
 * C2 version 11, `canonicalAuthority`), restated for the inspection service
 * as every other contract value it relies on is (`egress-inspect.ts`,
 * `RUNTIME_INSPECTION_CONTRACT`): the Verifier does not depend on the
 * contracts package. `tests/unit/verifier/egress-inspect-contract.test.ts`
 * runs the contract's shared vectors through this copy and the contract's
 * own function, so the two cannot drift.
 *
 * The rule: an origin `https://host[:port]`, printable ASCII, no path (not
 * even `/`), query, fragment, user information or percent-encoding; the
 * host lower-cased as a DNS name with no empty label (no trailing dot) and
 * a last label that is not a number (all digits, or `0x` and hex digits;
 * an IDN only in its `xn--` form), four
 * decimal IPv4 octets, or a bracketed IPv6 literal in RFC 5952 form with no
 * embedded IPv4 or zone; a port 1 to 65535 with no leading zero, 443
 * omitted. `null` is a refusal.
 */

export function canonicalAuthority(origin: string): string | null {
  if (typeof origin !== 'string' || origin.length === 0) return null;
  if (origin.length > 300 || !/^[\x21-\x7e]+$/.test(origin)) return null;
  if (origin.slice(0, 8).toLowerCase() !== 'https://') return null;
  const rest = origin.slice(8);
  if (rest.length === 0 || /[/?#@\\%]/.test(rest)) return null;
  let host: string;
  let port: string | null = null;
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']');
    if (close < 0) return null;
    const v6 = canonicalIpv6(rest.slice(1, close));
    if (v6 === null) return null;
    host = `[${v6}]`;
    const tail = rest.slice(close + 1);
    if (tail !== '') {
      if (!tail.startsWith(':')) return null;
      port = tail.slice(1);
    }
  } else {
    const parts = rest.split(':');
    if (parts.length > 2) return null;
    const name = parts[0].toLowerCase();
    if (parts.length === 2) port = parts[1];
    if (/^[0-9.]+$/.test(name)) {
      if (!isCanonicalIpv4(name)) return null;
    } else if (!isDnsName(name)) {
      return null;
    }
    host = name;
  }
  if (port !== null) {
    if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) return null;
    if (port === '443') port = null;
  }
  return port === null ? host : `${host}:${port}`;
}

/** `https://` plus the canonical authority, or `null` when refused. */
export function canonicalHttpsOrigin(origin: string): string | null {
  const authority = canonicalAuthority(origin);
  return authority === null ? null : `https://${authority}`;
}

function isCanonicalIpv4(text: string): boolean {
  const octets = text.split('.');
  return (
    octets.length === 4 &&
    octets.every((o) => /^(0|[1-9][0-9]{0,2})$/.test(o) && Number(o) <= 255)
  );
}

function isDnsName(text: string): boolean {
  if (text.length === 0 || text.length > 253) return false;
  const labels = text.split('.');
  for (const label of labels) {
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return false;
  }
  // A last label a URL parser or resolver reads as a number (WHATWG "ends
  // in a number": all digits, or `0x` and hex digits) is refused, so a host
  // never names a DNS name to the signature and an IPv4 address to the
  // dialler.
  const last = labels[labels.length - 1];
  return !/^[0-9]+$/.test(last) && !/^0x[0-9a-f]*$/.test(last);
}

/** RFC 5952 text of an IPv6 address given without brackets, or `null`. */
function canonicalIpv6(text: string): string | null {
  if (!/^[0-9A-Fa-f:]{2,39}$/.test(text)) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const groupsOf = (part: string): string[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    return groups.every((g) => /^[0-9A-Fa-f]{1,4}$/.test(g)) ? groups : null;
  };
  const head = groupsOf(halves[0]);
  const tail = halves.length === 2 ? groupsOf(halves[1]) : [];
  if (head === null || tail === null) return null;
  let groups: number[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array(missing).fill('0'), ...tail].map((g) =>
      Number.parseInt(g, 16),
    );
  } else {
    if (head.length !== 8) return null;
    groups = head.map((g) => Number.parseInt(g, 16));
  }
  // The longest run of two or more zero groups, the first on a tie.
  let bestStart = -1;
  let bestLength = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j += 1;
    if (j - i > bestLength) {
      bestStart = i;
      bestLength = j - i;
    }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestLength < 2) return hex.join(':');
  const left = hex.slice(0, bestStart).join(':');
  const right = hex.slice(bestStart + bestLength).join(':');
  return `${left}::${right}`;
}
