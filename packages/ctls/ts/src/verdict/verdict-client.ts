// SPDX-License-Identifier: Apache-2.0

/**
 * @spellguard/ctls - Asking the Verifier for a signed verdict
 *
 * One client for every agent-side caller of the Verifier's verdict route
 * (`POST /v1/mcp/evaluate`): MCP Guard, and the SDK's tool wrappers, which
 * are MCP Guard's checks for tools an agent defines in its own code. Each
 * request carries a fresh nonce and the agent's management token. A 2xx
 * answer is read only once a Verifier that Spellguard attested signed it for
 * that nonce (#1259, #1915), so nothing else that can answer at the Verifier's
 * address (a rogue endpoint, a compromised hop, a DNS or proxy mistake) can
 * wave a call through.
 *
 * Unlike management, the client doesn't refuse a signature for its
 * timestamp: the nonce is fresh for every request, which already rules out a
 * replay, and agents run on machines whose clocks can be minutes off.
 */

import { verifyEnvelope } from '../crypto/signed-envelope';
import {
  VERDICT_NONCE_HEADER,
  VERDICT_SIGNATURE_HEADER,
  VERDICT_SIGNATURE_VERSION,
  newVerdictNonce,
  verdictSigningString,
} from './verdict-signature';

/** A Verifier session key Spellguard attested, and the id it signs under. */
export interface VerifierKey {
  verifierId: string;
  /** Ed25519 public key, 64 hex characters. */
  publicKey: string;
}

const PUBLIC_KEY = /^[0-9a-f]{64}$/i;
const SIGNATURE = /^[0-9a-f]{128}$/i;

/** Whether a value is a usable key entry from Spellguard. */
export function isVerifierKey(value: unknown): value is VerifierKey {
  if (value === null || typeof value !== 'object') return false;
  const { verifierId, publicKey } = value as Record<string, unknown>;
  return (
    typeof verifierId === 'string' &&
    verifierId.length > 0 &&
    typeof publicKey === 'string' &&
    PUBLIC_KEY.test(publicKey)
  );
}

/**
 * Why an answer's signature didn't check out.
 * - `no_keys`: Spellguard named no attested Verifier to check against.
 * - `missing`: the answer carries no signature.
 * - `malformed`: the signature header isn't `v1:<ts>:<128 hex>`.
 * - `bad_signature`: no known key signed this body for this nonce.
 */
export type VerdictSignatureFailure =
  | 'no_keys'
  | 'missing'
  | 'malformed'
  | 'bad_signature';

/**
 * Check a Verifier answer's signature against every key Spellguard named.
 * `body` is the exact response text the caller is about to parse.
 */
export async function checkVerdictSignature(input: {
  headerValue: string | null | undefined;
  nonce: string;
  body: string;
  keys: readonly VerifierKey[];
}): Promise<
  | { ok: true; verifierId: string }
  | { ok: false; reason: VerdictSignatureFailure }
> {
  if (input.keys.length === 0) return { ok: false, reason: 'no_keys' };
  if (!input.headerValue) return { ok: false, reason: 'missing' };
  const parts = input.headerValue.split(':');
  if (
    parts.length !== 3 ||
    parts[0] !== VERDICT_SIGNATURE_VERSION ||
    !/^\d{1,16}$/.test(parts[1]) ||
    !SIGNATURE.test(parts[2])
  ) {
    return { ok: false, reason: 'malformed' };
  }
  const timestamp = Number(parts[1]);
  for (const key of input.keys) {
    const valid = await verifyEnvelope(
      verdictSigningString({
        verifierId: key.verifierId,
        nonce: input.nonce,
        timestamp,
        body: input.body,
      }),
      parts[2],
      key.publicKey,
    );
    if (valid) return { ok: true, verifierId: key.verifierId };
  }
  return { ok: false, reason: 'bad_signature' };
}

/**
 * What the client needs from whoever holds the agent's credentials: MCP
 * Guard's proxy-connect session, or the SDK's discovery state.
 */
export interface VerdictSession {
  /** The agent-facing Verifier URL, without a trailing slash. */
  verifierUrl(): string;
  /** The management token the Verifier checks. */
  token(): string;
  /** How long ago the token was issued, in milliseconds; 0 when unknown. */
  tokenAgeMs(): number;
  /** Get a new token after the Verifier refused an old one. Throws when it can't. */
  renew(): Promise<void>;
  /** The keys a Verifier answer may be signed with. */
  keys(): readonly VerifierKey[];
  /**
   * Fetch the current keys after an answer failed its signature check (the
   * Verifier may have rotated its key). Never throws; callers rate-limit it.
   */
  refreshKeys(): Promise<void>;
}

/**
 * Why a request produced no verdict to act on.
 * - `unreachable`: network error, timeout or a 5xx. Fail-open may apply.
 * - `refused`: a 4xx, a configuration problem. Always blocks.
 * - `malformed`: a 2xx that isn't JSON. Always blocks.
 * - `unverified`: a 2xx no attested Verifier signed. Always blocks: it is
 *   what an impostor answering in the Verifier's place looks like.
 */
export type VerdictRequestFailureKind =
  | 'unreachable'
  | 'refused'
  | 'malformed'
  | 'unverified';

export class VerdictRequestFailure extends Error {
  constructor(
    readonly kind: VerdictRequestFailureKind,
    message: string,
    /**
     * A non-2xx answer's body, parsed as JSON when it was JSON. The Verifier
     * answers `503 { effect: 'block' }` when it can't load the agent's
     * policies: that answer is a decision to deny, and a caller honours a
     * deny from any answer (it is unsigned, but an impostor that says "block"
     * gains nothing), never an allow.
     */
    readonly answer?: unknown,
  ) {
    super(message);
  }
}

/** A 401 on a token younger than this is a refusal, not an expiry. */
export const FRESH_TOKEN_MS = 60_000;

/** Whether a non-2xx answer carries a decision that denies the call. */
export function answerDenies(answer: unknown): boolean {
  if (answer === null || typeof answer !== 'object') return false;
  const { effect, result } = answer as { effect?: unknown; result?: unknown };
  return effect === 'block' || effect === 'redact' || result === 'block';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export class VerdictClient {
  constructor(
    private readonly session: VerdictSession,
    private readonly options: {
      /** Milliseconds to wait for an answer. */
      timeout: number;
      /** Optional extra HTTP headers attached to each Verifier check request. */
      extraHeaders?: () => Record<string, string>;
    },
  ) {}

  /**
   * POST to the Verifier with the management token, and return the signed
   * answer's parsed body. A 401 on a token old enough to have expired (a
   * laptop that slept through its refresh) means renew once and retry. A 401
   * on a fresh token is not an expiry: the Verifier doesn't trust this
   * Spellguard's tokens, and renewing would only repeat the request. That is
   * a refusal.
   *
   * A 2xx is read only once its signature checks out. Other answers aren't
   * checked: a refusal blocks anyway, and an impostor can always make the
   * Verifier look unreachable by not answering.
   *
   * Throws a `VerdictRequestFailure` for anything but a signed 2xx JSON body.
   */
  async post(path: string, body: unknown): Promise<unknown> {
    let { res, nonce } = await this.send(path, body);
    if (res.status === 401 && this.session.tokenAgeMs() >= FRESH_TOKEN_MS) {
      await res.body?.cancel();
      try {
        await this.session.renew();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new VerdictRequestFailure(
          'unreachable',
          `the management token expired and renewing it failed: ${message}`,
        );
      }
      ({ res, nonce } = await this.send(path, body));
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const detail = `${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`;
      throw res.status >= 500
        ? new VerdictRequestFailure(
            'unreachable',
            `the Verifier answered ${detail}`,
            parseJson(text),
          )
        : new VerdictRequestFailure(
            'refused',
            `the Verifier refused the check (${detail})`,
            parseJson(text),
          );
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new VerdictRequestFailure(
        'unreachable',
        `the Verifier's answer was cut off: ${message}`,
      );
    }
    await this.checkSignature(res, text, nonce);
    const parsed = parseJson(text);
    if (parsed === undefined) {
      throw new VerdictRequestFailure(
        'malformed',
        'the Verifier answered with non-JSON',
      );
    }
    return parsed;
  }

  /**
   * Throw unless an attested Verifier signed this answer. A signature no
   * known key matches may come from a key the Verifier rotated to since the
   * keys were last fetched, so fetch them once and check again before
   * refusing.
   */
  private async checkSignature(
    res: Response,
    text: string,
    nonce: string,
  ): Promise<void> {
    const check = () =>
      checkVerdictSignature({
        headerValue: res.headers.get(VERDICT_SIGNATURE_HEADER),
        nonce,
        body: text,
        keys: this.session.keys(),
      });
    let verdict = await check();
    if (
      !verdict.ok &&
      (verdict.reason === 'bad_signature' || verdict.reason === 'no_keys')
    ) {
      await this.session.refreshKeys();
      verdict = await check();
    }
    if (verdict.ok) return;
    const why = {
      no_keys: 'Spellguard names no attested Verifier to check it against',
      missing: 'it is not signed',
      malformed: 'its signature is unreadable',
      bad_signature: 'no attested Verifier signed it',
    }[verdict.reason];
    throw new VerdictRequestFailure(
      'unverified',
      `the Verifier's answer can't be trusted: ${why}`,
    );
  }

  private async send(
    path: string,
    body: unknown,
  ): Promise<{ res: Response; nonce: string }> {
    const nonce = newVerdictNonce();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeout);
    try {
      const targetUrl = `${this.session.verifierUrl()}${path}`;
      const rawExtra = this.options.extraHeaders
        ? this.options.extraHeaders()
        : {};
      // Only attach operator-supplied extra headers (such as the MCP Guard
      // provenance secret) to HTTPS Verifier origins (or loopback in local dev)
      // and disable redirect following so custom headers are never disclosed
      // to a redirected origin.
      const hasExtra = Object.keys(rawExtra).length > 0;
      let extraHeaders: Record<string, string> = {};
      if (hasExtra) {
        let safeForSecret = false;
        try {
          const parsed = new URL(targetUrl);
          safeForSecret =
            parsed.protocol === 'https:' ||
            parsed.hostname === 'localhost' ||
            parsed.hostname === '127.0.0.1';
        } catch {
          safeForSecret = false;
        }
        if (safeForSecret) extraHeaders = rawExtra;
      }
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          ...extraHeaders,
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.session.token()}`,
          [VERDICT_NONCE_HEADER]: nonce,
        },
        body: JSON.stringify(body),
        ...(Object.keys(extraHeaders).length > 0
          ? { redirect: 'error' as const }
          : {}),
        signal: controller.signal,
      });
      return { res, nonce };
    } catch (err) {
      const message = controller.signal.aborted
        ? `no answer within ${this.options.timeout} ms`
        : err instanceof Error
          ? err.message
          : String(err);
      throw new VerdictRequestFailure(
        'unreachable',
        `the Verifier is unreachable: ${message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
