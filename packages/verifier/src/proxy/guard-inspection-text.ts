// SPDX-License-Identifier: Apache-2.0

/**
 * The text an agent would read in a JSON value, for remote MCP Guard's
 * inspection: every string value, decoded, in document order, and every
 * object key that is not an MCP or JSON Schema structural word. Schema
 * property names, enum values, defaults, `_meta` entries, annotations and
 * prompt arguments all come through. Nothing is cut: the caller bounds the
 * input before it gets here.
 */

/** Keys whose names carry no author text. Their values are always read. */
const STRUCTURAL_KEYS: ReadonlySet<string> = new Set([
  // JSON-RPC and MCP
  'jsonrpc',
  'id',
  'method',
  'params',
  'result',
  'error',
  'code',
  'message',
  'data',
  'content',
  'type',
  'text',
  'structuredContent',
  'isError',
  '_meta',
  'uri',
  'mimeType',
  'name',
  'title',
  'description',
  'blob',
  'resource',
  'annotations',
  'audience',
  'priority',
  'lastModified',
  'contents',
  'messages',
  'role',
  'progressToken',
  'progress',
  'total',
  'cursor',
  'nextCursor',
  'tools',
  'prompts',
  'resources',
  'resourceTemplates',
  'inputSchema',
  'outputSchema',
  'arguments',
  'uriTemplate',
  'icons',
  'src',
  'sizes',
  'theme',
  'serverInfo',
  'version',
  'protocolVersion',
  'capabilities',
  'instructions',
  'listChanged',
  'subscribe',
  'logging',
  'completions',
  'experimental',
  'readOnlyHint',
  'destructiveHint',
  'idempotentHint',
  'openWorldHint',
  'execution',
  'taskSupport',
  'size',
  'websiteUrl',
  'resultType',
  'ttlMs',
  'cacheScope',
  'level',
  'logger',
  // JSON Schema
  '$schema',
  '$id',
  '$ref',
  '$defs',
  'definitions',
  '$anchor',
  '$dynamicRef',
  '$dynamicAnchor',
  '$comment',
  'properties',
  'patternProperties',
  'additionalProperties',
  'items',
  'prefixItems',
  'required',
  'enum',
  'const',
  'default',
  'examples',
  'format',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
  'dependentRequired',
  'dependentSchemas',
  'propertyNames',
  'contains',
  'minContains',
  'maxContains',
  'unevaluatedItems',
  'unevaluatedProperties',
  'contentEncoding',
  'contentMediaType',
  'contentSchema',
  'deprecated',
  'readOnly',
  'writeOnly',
  'nullable',
]);

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

/** A base64 blob's text, when it decodes to valid UTF-8; otherwise null. */
function decodeTextBlob(blob: string): string | null {
  try {
    const binary = atob(blob);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return UTF8.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Every string an agent could read in `value`, one per line. Iterative, so
 * a deep document can't exhaust the stack.
 */
export function inspectionText(value: unknown): string {
  const out: string[] = [];
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const next = stack.pop();
    if (typeof next === 'string') {
      out.push(next);
      continue;
    }
    if (next === null || typeof next !== 'object') continue;
    if (Array.isArray(next)) {
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
      continue;
    }
    const entries = Object.entries(next as Record<string, unknown>);
    for (let i = entries.length - 1; i >= 0; i--) {
      const [key, child] = entries[i] as [string, unknown];
      // A host shows a text blob as its decoded text: judge that too.
      if (key === 'blob' && typeof child === 'string') {
        const decoded = decodeTextBlob(child);
        if (decoded !== null) stack.push(decoded);
      }
      stack.push(child);
      // A key is read before its value.
      if (!STRUCTURAL_KEYS.has(key)) stack.push(key);
    }
  }
  return out.join('\n');
}
