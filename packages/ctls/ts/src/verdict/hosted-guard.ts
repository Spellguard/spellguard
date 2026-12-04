// SPDX-License-Identifier: Apache-2.0

export const HOSTED_GUARD_POLICY_PATH = '/internal/hosted-guard/evaluate';
export const HOSTED_GUARD_POLICY_TOKEN_TYPE = 'hosted_guard_policy';
export const HOSTED_GUARD_POLICY_TOKEN_TTL_SECONDS = 15;
export const HOSTED_GUARD_POLICY_MAX_PAYLOAD_BYTES = 512 * 1024;
export const HOSTED_GUARD_POLICY_MAX_REQUEST_BYTES =
  HOSTED_GUARD_POLICY_MAX_PAYLOAD_BYTES + 4096;
export const HOSTED_GUARD_POLICY_MAX_RESPONSE_BYTES = 2048;

export interface HostedGuardTextResult {
  content: [{ type: 'text'; text: string }];
  isError?: boolean;
}

export type HostedGuardPolicyCheck =
  | { direction: 'discovery' }
  | { direction: 'outbound'; arguments: Record<string, unknown> }
  | { direction: 'inbound'; result: HostedGuardTextResult };

export type HostedGuardPolicyRequest = HostedGuardPolicyCheck & {
  organizationId: string;
  agentId: string;
  upstream: string;
  tool: string;
  correlationId: string;
};

export interface HostedGuardPolicyVerdict {
  requestHash: string;
  decision: 'allow' | 'flag' | 'block';
  rule?: string;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const toolPattern = /^[A-Za-z0-9_.-]{1,128}$/;
const metadataPattern = /^[A-Za-z0-9_.:-]{1,128}$/;
const digestPattern = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCanonicalUpstream(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.href === value
    );
  } catch {
    return false;
  }
}

function isTextResult(value: unknown): value is HostedGuardTextResult {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => key !== 'content' && key !== 'isError') ||
    ('isError' in value && typeof value.isError !== 'boolean') ||
    !Array.isArray(value.content) ||
    value.content.length !== 1
  ) {
    return false;
  }
  const item: unknown = value.content[0];
  return (
    isRecord(item) &&
    Object.keys(item).length === 2 &&
    item.type === 'text' &&
    typeof item.text === 'string'
  );
}

export function isHostedGuardPolicyRequest(
  value: unknown,
): value is HostedGuardPolicyRequest {
  if (
    !isRecord(value) ||
    typeof value.agentId !== 'string' ||
    !uuidPattern.test(value.agentId) ||
    typeof value.organizationId !== 'string' ||
    !uuidPattern.test(value.organizationId) ||
    !isCanonicalUpstream(value.upstream) ||
    typeof value.tool !== 'string' ||
    !toolPattern.test(value.tool) ||
    typeof value.correlationId !== 'string' ||
    !metadataPattern.test(value.correlationId)
  ) {
    return false;
  }

  const fieldCount = Object.keys(value).length;
  switch (value.direction) {
    case 'discovery':
      return fieldCount === 6;
    case 'outbound':
      return fieldCount === 7 && isRecord(value.arguments);
    case 'inbound':
      return fieldCount === 7 && isTextResult(value.result);
    default:
      return false;
  }
}

/** The signed response carries only the winning rule's stable identifier. */
export function isHostedGuardRule(value: unknown): value is string {
  return typeof value === 'string' && metadataPattern.test(value);
}

export function isHostedGuardPolicyVerdict(
  value: unknown,
): value is HostedGuardPolicyVerdict {
  return (
    isRecord(value) &&
    typeof value.requestHash === 'string' &&
    digestPattern.test(value.requestHash) &&
    (value.decision === 'allow' ||
      value.decision === 'flag' ||
      value.decision === 'block') &&
    ('rule' in value
      ? Object.keys(value).length === 3 && isHostedGuardRule(value.rule)
      : Object.keys(value).length === 2)
  );
}

export function hostedGuardPayloadWithinLimit(
  request: HostedGuardPolicyRequest,
): boolean {
  if (request.direction === 'discovery') return true;
  const payload =
    request.direction === 'outbound' ? request.arguments : request.result;
  return (
    new TextEncoder().encode(JSON.stringify(payload)).byteLength <=
    HOSTED_GUARD_POLICY_MAX_PAYLOAD_BYTES
  );
}

export async function readHostedGuardPolicyBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<string> {
  if (!body) throw new Error('Missing hosted Guard policy body');

  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let text = '';
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      size += chunk.value.byteLength;
      if (size > maxBytes)
        throw new Error('Hosted Guard policy body too large');
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
