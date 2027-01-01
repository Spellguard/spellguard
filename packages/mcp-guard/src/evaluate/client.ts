// SPDX-License-Identifier: Apache-2.0

import {
  VerdictClient,
  VerdictRequestFailure,
  answerDenies,
} from '@spellguard/ctls/verdict';
import type { AuthClient } from '../auth/client';
import type {
  Detection,
  EvaluateBatchRequest,
  EvaluateBatchResponse,
  EvaluateRequest,
  EvaluateResponse,
  Redaction,
} from '../types';

const VERDICTS = new Set(['allow', 'block', 'flag']);

/** A block the guard decides itself, in the Verifier's verdict shape. */
export function guardBlock(policy: string, detail: string): EvaluateResponse {
  return {
    result: 'block',
    detections: [{ engine: 'mcp-guard', policy, confidence: 1, detail }],
    redactions: [],
    source: 'guard',
  };
}

function isDetections(value: unknown): value is Detection[] {
  return (
    Array.isArray(value) &&
    value.every(
      (d) =>
        d !== null &&
        typeof d === 'object' &&
        typeof (d as Detection).policy === 'string',
    )
  );
}

function isRedactions(value: unknown): value is Redaction[] {
  return (
    Array.isArray(value) &&
    value.every(
      (r) =>
        r !== null &&
        typeof r === 'object' &&
        typeof (r as Redaction).start === 'number' &&
        typeof (r as Redaction).end === 'number',
    )
  );
}

/**
 * Read one verdict strictly. Anything that isn't a known verdict with
 * detection and redaction arrays is malformed, and a malformed verdict blocks
 * (#1501: a 200 with no `result` used to be forwarded).
 */
export function parseVerdict(
  body: unknown,
): Omit<EvaluateResponse, 'source'> | null {
  if (body === null || typeof body !== 'object') return null;
  const v = body as Record<string, unknown>;
  if (typeof v.result !== 'string' || !VERDICTS.has(v.result)) return null;
  const detections = v.detections ?? [];
  const redactions = v.redactions ?? [];
  if (!isDetections(detections) || !isRedactions(redactions)) return null;
  return {
    result: v.result as EvaluateResponse['result'],
    detections,
    redactions,
  };
}

/**
 * Read a batch verdict strictly: exactly one valid verdict per message sent,
 * matched by id.
 */
export function parseBatchVerdict(
  body: unknown,
  messageIds: string[],
): EvaluateBatchResponse['results'] | null {
  if (body === null || typeof body !== 'object') return null;
  const results = (body as { results?: unknown }).results;
  if (!Array.isArray(results) || results.length !== messageIds.length) {
    return null;
  }
  const expected = new Set(messageIds);
  const seen = new Set<string>();
  const parsed: EvaluateBatchResponse['results'] = [];
  for (const entry of results) {
    const id = (entry as { messageId?: unknown } | null)?.messageId;
    if (typeof id !== 'string' || !expected.has(id) || seen.has(id)) {
      return null;
    }
    seen.add(id);
    const verdict = parseVerdict(entry);
    if (!verdict) return null;
    parsed.push({ messageId: id, ...verdict });
  }
  return parsed;
}

const MCP_GUARD_SECRET_HEADER = 'X-Spellguard-Mcp-Guard-Secret';

/**
 * Only use an explicitly provided `guardSecret` on isolated, operator-controlled
 * Guard instances — never read an ambient environment variable so local stdio
 * proxies cannot accidentally opt in or expose a deployment-wide secret.
 */
function resolveGuardSecret(explicit?: string): string | undefined {
  const trimmed = explicit?.trim();
  return trimmed || undefined;
}

export class EvaluateClient {
  private readonly verdicts: VerdictClient;

  constructor(
    private authClient: AuthClient,
    private options: {
      failOpen: boolean;
      timeout: number;
      /**
       * Optional shared secret proving to the Verifier that this request came
       * from a trusted MCP Guard proxy outside the acting agent's trust
       * boundary (#2844).
       */
      guardSecret?: string;
    },
  ) {
    // The one signed-request client (`@spellguard/ctls`), on the guard's
    // proxy-connect session: a 401 on an old token reconnects, and a
    // signature no known key matches asks Spellguard for the current keys.
    this.verdicts = new VerdictClient(
      {
        verifierUrl: () => authClient.getVerifierUrl(),
        token: () => authClient.getToken(),
        tokenAgeMs: () => authClient.tokenAgeMs(),
        renew: () => authClient.reconnect(),
        keys: () => authClient.getVerifierKeys(),
        refreshKeys: () => authClient.refreshVerifierKeys(),
      },
      {
        timeout: options.timeout,
        extraHeaders: (): Record<string, string> => {
          const secret = resolveGuardSecret(this.options.guardSecret);
          return secret ? { [MCP_GUARD_SECRET_HEADER]: secret } : {};
        },
      },
    );
  }

  /** Check one payload. Never throws: a failure becomes a block (or unscanned when fail-open). */
  async evaluate(request: EvaluateRequest): Promise<EvaluateResponse> {
    try {
      const body = await this.post('/v1/mcp/evaluate', request);
      const verdict = parseVerdict(body);
      if (!verdict) {
        throw new VerdictRequestFailure(
          'malformed',
          'the Verifier answered without a readable verdict',
        );
      }
      return { ...verdict, source: 'verifier' };
    } catch (err) {
      return this.failure(err);
    }
  }

  /** Check several messages in one request. Never throws. */
  async evaluateBatch(
    request: EvaluateBatchRequest,
  ): Promise<EvaluateBatchResponse> {
    const ids = request.messages.map((m) => m.messageId);
    let fallback: EvaluateResponse;
    try {
      const body = await this.post('/v1/mcp/evaluate', request);
      const results = parseBatchVerdict(body, ids);
      if (results) return { results, source: 'verifier' };
      fallback = this.failure(
        new VerdictRequestFailure(
          'malformed',
          'the Verifier answered without a verdict for every message',
        ),
      );
    } catch (err) {
      fallback = this.failure(err);
    }
    return {
      results: ids.map((messageId) => ({
        messageId,
        result: fallback.result,
        detections: fallback.detections,
        redactions: [],
      })),
      source: 'guard',
    };
  }

  /**
   * Which of these tool names the agent's approved-tools policy lets it call,
   * or null when the Verifier can't say (unreachable, refused, or an older
   * Verifier without the endpoint). Null means "show every tool": hiding is a
   * convenience, and every call is still checked when it is made.
   */
  async allowedTools(names: string[]): Promise<Set<string> | null> {
    if (names.length === 0) return new Set();
    try {
      const body = (await this.post('/v1/mcp/tools', {
        agentId: this.authClient.getAgentId(),
        tools: names,
      })) as { allowed?: unknown };
      if (
        !Array.isArray(body?.allowed) ||
        !body.allowed.every((n) => typeof n === 'string')
      ) {
        throw new VerdictRequestFailure('malformed', 'unreadable tool list');
      }
      return new Set(body.allowed as string[]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[mcp-guard] Could not read the approved-tools list (${message}); showing every tool. Each call is still checked.`,
      );
      return null;
    }
  }

  private post(path: string, body: unknown): Promise<unknown> {
    return this.verdicts.post(path, body);
  }

  /**
   * The guard's answer when the Verifier gave no verdict to act on. The kinds
   * are the shared client's (`@spellguard/ctls` verdict-client):
   * `unreachable` (network error, timeout or a 5xx) passes unscanned when
   * fail-open, unless the answer itself denies the call; `refused` (a 4xx),
   * `malformed` and `unverified` (a 2xx no attested Verifier signed, which is
   * what an impostor looks like) always block.
   */
  private failure(err: unknown): EvaluateResponse {
    const failure =
      err instanceof VerdictRequestFailure
        ? err
        : new VerdictRequestFailure(
            'unreachable',
            err instanceof Error ? err.message : String(err),
          );
    // A 5xx that says "block" (the Verifier could not load the agent's
    // policies) is the Verifier deciding, not the Verifier missing: it
    // blocks even fail-open, as it does for the SDK's tool wrappers.
    if (
      failure.kind === 'unreachable' &&
      this.options.failOpen &&
      !answerDenies(failure.answer)
    ) {
      console.error(
        `[mcp-guard] ${failure.message}; fail-open, so this passes unscanned.`,
      );
      return {
        result: 'unscanned',
        detections: [],
        redactions: [],
        source: 'guard',
      };
    }
    const policy = {
      unreachable: 'verifier-unreachable',
      refused: 'verifier-refused',
      malformed: 'malformed-verdict',
      unverified: 'unverified-verdict',
    }[failure.kind];
    return guardBlock(policy, `Blocked for safety: ${failure.message}.`);
  }
}
