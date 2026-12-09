// SPDX-License-Identifier: Apache-2.0

import { formatRecipientAddress, parseRecipientAddress } from '@spellguard/amp';
import { lookupAgentPolicies } from '../management/policy-cache';

/**
 * Which agent a recipient address names, from a given sender (#2323).
 *
 * A bare name (`researcher`) names an agent in the sender's organization;
 * `<org>/<agent>` names an agent in the organization with that slug. Agent
 * slugs are unique across organizations, so a bare name used to reach
 * whichever organization held it: a prompt that mentioned "the
 * report-generator" was delivered to another organization's agent of that
 * name. Every route that takes a recipient name (bilateral and unilateral
 * sends, `/agents/resolve`) scopes it here first, before anything contacts the
 * agent.
 *
 * An agent outside the address's scope is reported exactly as an agent that
 * does not exist, so the answer never says that some other organization has
 * an agent by that name.
 */
export type RecipientScope =
  | { readonly ok: true; readonly agentId: string }
  | {
      readonly ok: false;
      /**
       * `not_found`: no agent by that address in its scope (or none at all).
       * `unavailable`: management did not answer for the sender or the
       * recipient, so the address could not be scoped; fail closed. The text
       * keeps "policy data unavailable", which clients read as transient.
       */
      readonly reason: 'not_found' | 'unavailable';
      readonly error: string;
    };

const SENDER_UNAVAILABLE: RecipientScope = {
  ok: false,
  reason: 'unavailable',
  error: 'Blocked: sender policy data unavailable (fail-closed)',
};

const RECIPIENT_UNAVAILABLE: RecipientScope = {
  ok: false,
  reason: 'unavailable',
  error: 'Blocked: recipient policy data unavailable (fail-closed)',
};

/** The routers' long-standing not-found text; clients match on it. */
function notFound(address: string, detail?: string): RecipientScope {
  return {
    ok: false,
    reason: 'not_found',
    error: `Recipient not found: ${address}${detail ? ` (${detail})` : ''}`,
  };
}

/**
 * Scope `address` to `senderAgentId`'s organization and return the agent id
 * it names. `senderAgentId` is `null` for an anonymous caller, which has no
 * organization: only a qualified address resolves for it.
 *
 * Without management (`MANAGEMENT_URL` unset) there is one tenant and no
 * organizations: a bare name is the agent id, and a qualified address is
 * refused, since its organization cannot be checked.
 */
export async function scopeRecipient(
  address: string,
  senderAgentId: string | null,
): Promise<RecipientScope> {
  const parsed = parseRecipientAddress(address);
  if (!parsed) return notFound(address);
  const canonical = formatRecipientAddress(parsed);

  if (!process.env.MANAGEMENT_URL) {
    return parsed.scope === 'own'
      ? { ok: true, agentId: parsed.agent }
      : notFound(
          canonical,
          'an organization-qualified address needs Spellguard management',
        );
  }

  if (parsed.scope === 'org') {
    const recipient = await lookupAgentPolicies(parsed.agent);
    if (recipient.status === 'unavailable') return RECIPIENT_UNAVAILABLE;
    // A management deploy that predates `organizationSlug` cannot confirm
    // the organization; such an address is not delivered.
    return recipient.status === 'found' &&
      recipient.config.organizationSlug === parsed.org
      ? { ok: true, agentId: parsed.agent }
      : notFound(canonical);
  }

  // A bare name: the sender's own organization, so first the sender's.
  if (senderAgentId === null) return notFound(canonical);
  const sender = await lookupAgentPolicies(senderAgentId);
  // The sender is authenticated, so management not answering for it is
  // never "no such agent": fail closed either way.
  if (sender.status !== 'found') return SENDER_UNAVAILABLE;
  const senderOrg = sender.config.organizationId;
  // An agent whose organization was deleted has no organization to name.
  if (!senderOrg) return notFound(canonical);

  const recipient = await lookupAgentPolicies(parsed.agent);
  if (recipient.status === 'unavailable') return RECIPIENT_UNAVAILABLE;
  return recipient.status === 'found' &&
    recipient.config.organizationId === senderOrg
    ? { ok: true, agentId: parsed.agent }
    : notFound(canonical);
}
