// SPDX-License-Identifier: Apache-2.0

/**
 * The address an agent sends a message to (#2323).
 *
 * A bare agent name (`researcher`) means an agent in the sender's own
 * organization. Reaching an agent in another organization takes that
 * organization's slug: `<org>/<agent>` (`larkspur/ropewalk-upkeep`). The
 * organization is never inferred: a name that is not in the sender's
 * organization is not found, even when another organization has an agent by
 * that name.
 *
 * Shared by the Verifier, which resolves an address against the sender's
 * organization, and the client SDKs, which read addresses out of prompts.
 * Python mirror: `packages/amp/py/spellguard_amp/recipient_address.py`.
 */
export type RecipientAddress =
  /** A bare name: an agent in the sender's own organization. */
  | { readonly scope: 'own'; readonly agent: string }
  /** `<org>/<agent>`: an agent in the organization whose slug is `org`. */
  | { readonly scope: 'org'; readonly org: string; readonly agent: string };

/** The separator between an organization slug and an agent name. */
export const RECIPIENT_ADDRESS_SEPARATOR = '/';

const SEGMENT = /^[a-z0-9-]{1,64}$/;
const HAS_ALNUM = /[a-z0-9]/;

/**
 * One address segment as agent ids have always been normalized: lowercase,
 * and anything but a letter, digit or hyphen becomes a hyphen ("Agent B" →
 * "agent-b"). Never applied to a whole address: it would turn the separator
 * into a hyphen and `larkspur/upkeep` into the bare name `larkspur-upkeep`.
 */
export function normalizeAddressSegment(segment: string): string {
  return segment
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-');
}

/**
 * Parse an address: `agent` or `org/agent`, with an optional leading `@`.
 * Returns `null` for anything else (an empty segment, more than one `/`, or a
 * segment with no letter or digit), so a malformed address is never read as
 * some other agent's name.
 */
export function parseRecipientAddress(raw: string): RecipientAddress | null {
  const text = raw.trim().replace(/^@/, '');
  const parts = text.split(RECIPIENT_ADDRESS_SEPARATOR);
  if (parts.length > 2) return null;
  const segments = parts.map(normalizeAddressSegment);
  if (!segments.every((s) => SEGMENT.test(s) && HAS_ALNUM.test(s))) {
    return null;
  }
  if (segments.length === 1) return { scope: 'own', agent: segments[0] };
  return { scope: 'org', org: segments[0], agent: segments[1] };
}

/** The canonical text of an address: `agent` or `org/agent`. */
export function formatRecipientAddress(address: RecipientAddress): string {
  return address.scope === 'org'
    ? `${address.org}${RECIPIENT_ADDRESS_SEPARATOR}${address.agent}`
    : address.agent;
}
