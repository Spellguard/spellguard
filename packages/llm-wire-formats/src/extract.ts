// SPDX-License-Identifier: Apache-2.0

/**
 * Turn raw model-API HTTP bodies into the text the policy engines evaluate.
 *
 * Three wire formats, recognised by path (see `classify`):
 *
 * - `anthropic-messages`: Anthropic's Messages API, and the providers that
 *   offer an Anthropic-compatible endpoint.
 * - `openai-responses`: OpenAI's Responses API, and Responses-compatible
 *   endpoints.
 * - `openai-chat`: OpenAI Chat Completions, which OpenRouter and most other
 *   providers and local servers speak.
 *
 * Requests are split into `current` (the instruction channel and the newest
 * turn, meaning every message after the last model item) and `history`
 * (earlier turns, including what the model wrote, typed `model`, and the tool
 * definitions). Some Messages clients keep the conversation on the server
 * and send only the new turn; most Responses and Chat Completions clients
 * resend the whole conversation on every call. Text on
 * the vendor's instruction channel is typed `system` (see SYSTEM). The
 * Anthropic `system` field is evaluated too, because a sandboxed process can
 * pass anything there (a system prompt read from a file, for example).
 * So are tool definitions, typed `system` as well: an MCP server or a process
 * can write anything into a tool's description or schema. Every part keeps a
 * `replace` handle on the parsed body, so one part can be withheld and the
 * rest forwarded.
 *
 * A block or item with no rule here is evaluated by its text, with binary
 * payloads left out (see `textOf`), so content in a shape this parser does
 * not know is still checked. A model call with no content at all is
 * evaluated whole.
 *
 * Responses: completion text and tool-call arguments, assembled from SSE as
 * units arrive, or from the JSON body when the call did not stream.
 *
 * Moved here from the OpenShell middleware's extractor so the Verifier's LLM
 * gateway reads the same formats with the same code.
 */

// A namespace import, not named ones: the Verifier also runs in a Cloudflare
// Worker, whose `node:zlib` may lack a codec (zstd). A missing named export
// would fail the whole bundle at link time; a missing member here fails only
// the call that needs it, as an UnsupportedEncodingError.
import * as zlib from 'node:zlib';

/** The parts of a request target a wire format is recognised by. */
export interface RequestTarget {
  host?: string;
  method?: string;
  path: string;
}

export type EndpointKind =
  | 'anthropic-messages'
  | 'openai-responses'
  | 'openai-chat';

export interface ContentPart {
  type: string;
  value: string;
}

/**
 * Part type for the agent vendor's instruction channel (Anthropic `system`
 * and system-role messages, OpenAI `instructions` and developer messages).
 * The verifier skips injection detectors on it; content checks still run.
 */
export const SYSTEM = 'system';

/**
 * Part type for text the model wrote, sent back to it as history: assistant
 * messages, tool calls, thinking and reasoning summaries. The harness only
 * echoes what the model said, but a process that rewrites history can put
 * anything there, so it is evaluated once like other history. The verifier
 * skips injection detectors on it.
 */
export const MODEL = 'model';

/** Cap on a decompressed body; OpenShell caps the compressed one at 4 MiB. */
export const MAX_DECODED_BYTES = 32 * 1024 * 1024;

/**
 * The wire format of a model call, from its path. Which hosts reach this
 * middleware at all is the sandbox policy's choice
 * (`network_middlewares.<name>.endpoints.include`), so a provider is added by
 * listing its host there; the path says how to read the call:
 *
 * - `…/v1/messages`, `…/v1/messages/count_tokens`: Anthropic Messages.
 *   `count_tokens` carries the same body as a model call: a client can send
 *   file contents there to check whether a large read fits. Claude on Vertex
 *   AI sends the same body to `…/publishers/anthropic/models/<model>:rawPredict`
 *   and `:streamRawPredict`.
 * - `…/chat/completions`: OpenAI Chat Completions (`/v1/chat/completions` on
 *   OpenAI, `/api/v1/chat/completions` on OpenRouter, Azure's deployment
 *   paths, Gemini's OpenAI-compatible endpoint, vLLM, Ollama).
 * - `…/responses`: OpenAI Responses (`/v1/responses`, and other paths that
 *   end in `/responses`).
 *
 * Anything else on those hosts (telemetry, settings, batches, embeddings)
 * passes without evaluation.
 */
const VERTEX_ANTHROPIC_MODELS = '/publishers/anthropic/models/';

/**
 * `…/publishers/anthropic/models/<model>:rawpredict` or `:streamrawpredict`,
 * read without backtracking. The pattern this replaces,
 * /\/publishers\/anthropic\/models\/[^/]+:(stream)?rawpredict$/, retried
 * every colon in the model segment (#2180). The method is the text after the
 * last colon, and the model is the non-empty segment between the models prefix
 * and that colon.
 */
function isVertexAnthropic(path: string): boolean {
  const colon = path.lastIndexOf(':');
  if (colon < 0) return false;
  const method = path.slice(colon + 1);
  if (method !== 'rawpredict' && method !== 'streamrawpredict') return false;
  const slash = path.lastIndexOf('/', colon - 1);
  if (slash < 0 || slash >= colon - 1) return false;
  return path.slice(0, slash + 1).endsWith(VERTEX_ANTHROPIC_MODELS);
}

/** `path` without trailing slashes; a /\/+$/ replace is quadratic on a run. */
function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end--;
  return path.slice(0, end);
}

export function classify(
  target: RequestTarget | null | undefined,
): EndpointKind | null {
  if (!target || target.method?.toUpperCase() !== 'POST') return null;
  const path = trimTrailingSlashes(target.path.split('?')[0]).toLowerCase();
  if (
    path.endsWith('/v1/messages') ||
    path.endsWith('/v1/messages/count_tokens') ||
    isVertexAnthropic(path)
  ) {
    return 'anthropic-messages';
  }
  if (path.endsWith('/chat/completions')) return 'openai-chat';
  if (path.endsWith('/responses')) return 'openai-responses';
  return null;
}

export class UnsupportedEncodingError extends Error {}

/** The codings in `Content-Encoding`, in the order they were applied. */
function codings(contentEncoding: string | undefined): string[] {
  return (contentEncoding ?? '')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c && c !== 'identity');
}

/** A codec this runtime's `node:zlib` provides, or an UnsupportedEncodingError. */
function codec<K extends keyof typeof zlib>(name: K, coding: string) {
  const fn = zlib[name];
  if (typeof fn !== 'function') {
    throw new UnsupportedEncodingError(
      `content-encoding ${coding} is not available in this runtime`,
    );
  }
  return fn;
}

/** Undo `Content-Encoding`. Some clients compress requests with zstd. */
export function decodeBody(
  body: Buffer,
  contentEncoding: string | undefined,
  maxOutputLength = MAX_DECODED_BYTES,
): Buffer {
  let out = body;
  // Undo the codings in reverse order. Each step stops at the cap: zlib
  // throws a RangeError rather than allocate past `maxOutputLength`.
  for (const coding of codings(contentEncoding).reverse()) {
    const opts = { maxOutputLength };
    switch (coding) {
      case 'gzip':
      case 'x-gzip':
        out = codec('gunzipSync', coding)(out, opts);
        break;
      case 'deflate':
        out = codec('inflateSync', coding)(out, opts);
        break;
      case 'br':
        out = codec('brotliDecompressSync', coding)(out, opts);
        break;
      case 'zstd':
        out = codec('zstdDecompressSync', coding)(out, opts);
        break;
      default:
        throw new UnsupportedEncodingError(
          `unsupported content-encoding ${coding}`,
        );
    }
  }
  return out;
}

/**
 * Apply `Content-Encoding` again to a body `decodeBody` decoded, so a
 * replacement body matches the header the agent sent.
 */
export function encodeBody(
  body: Buffer,
  contentEncoding: string | undefined,
): Buffer {
  let out = body;
  for (const coding of codings(contentEncoding)) {
    switch (coding) {
      case 'gzip':
      case 'x-gzip':
        out = codec('gzipSync', coding)(out);
        break;
      case 'deflate':
        out = codec('deflateSync', coding)(out);
        break;
      case 'br':
        out = codec('brotliCompressSync', coding)(out);
        break;
      case 'zstd':
        out = codec('zstdCompressSync', coding)(out);
        break;
      default:
        throw new UnsupportedEncodingError(
          `unsupported content-encoding ${coding}`,
        );
    }
  }
  return out;
}

type Json = Record<string, unknown>;

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isObj = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A content part and the place in the parsed body it was read from, so the
 * request leg can replace that one part and forward the rest.
 */
export interface LocatedPart extends ContentPart {
  replace(value: string): void;
  /**
   * Set on the one part of a request the parser found no content in: the
   * whole body. It cannot be withheld on its own, so a block denies.
   */
  wholeBody?: true;
}

/** Collects located parts. Empty and non-string values are not content. */
class Parts {
  readonly list: LocatedPart[] = [];

  add(type: string, value: unknown, replace: (value: string) => void): void {
    if (typeof value === 'string' && value.length > 0) {
      this.list.push({ type, value, replace });
    }
  }
}

/** Keys whose values are declared to be base64 bytes or ciphertext. */
const PAYLOAD_KEYS = new Set(['file_data', 'encrypted_content']);
const DATA_URL = /^data:[^,]*;base64,/;

/**
 * A declared payload this short is read as it is: no real image or file is
 * this small, and a short value is cheap to check.
 */
export const SHORT_PAYLOAD_CHARS = 4096;

/**
 * The text in a structured value: its object keys and strings, one per line,
 * in order.
 *
 * - Numbers and booleans are left out. They are structure, not text, and a
 *   tool schema's `"maximum": 9007199254740991` reads as a card number to a
 *   secrets policy.
 * - A value declared to be bytes is read only when it is text: as it is when
 *   short, otherwise base64-decoded when that gives text (a text file sent as
 *   `file_data`). Image, audio and other binary bytes are left out; they are
 *   not text a policy can judge, and would dwarf the rest. Declared means a
 *   data URL, `file_data`, `encrypted_content`, or a `data` field whose
 *   holder describes bytes (a base64 source, audio, redacted thinking). Any
 *   other `data` field is read like any other string.
 */
export function textOf(value: unknown): string {
  return scan(value).lines.join('\n');
}

/** Keys whose values describe a payload rather than carry content. */
const STRUCTURE_KEYS = new Set(['type', 'media_type', 'detail', 'format']);

/** Whether a string under `key` in `holder` is declared to be bytes. */
function declaredPayload(key: string, value: string, holder: unknown): boolean {
  if (PAYLOAD_KEYS.has(key) || DATA_URL.test(value)) return true;
  if (key !== 'data' || !isObj(holder)) return false;
  return (
    holder.type === 'base64' ||
    holder.type === 'redacted_thinking' ||
    'media_type' in holder ||
    'format' in holder
  );
}

/**
 * The text a declared payload carries: itself when short, its decoded bytes
 * when they are text, otherwise nothing.
 */
function payloadText(value: string): string | undefined {
  if (value.length <= SHORT_PAYLOAD_CHARS) return value;
  const base64 = DATA_URL.test(value)
    ? value.slice(value.indexOf(',') + 1)
    : value;
  const decoded = Buffer.from(base64, 'base64').toString('utf8');
  return looksLikeText(decoded) ? decoded : undefined;
}

/** Valid UTF-8 with almost no control characters. */
function looksLikeText(text: string): boolean {
  if (text.length === 0 || text.includes('\uFFFD')) return false;
  let control = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) control++;
  }
  return control <= text.length / 100;
}

interface Scan {
  lines: string[];
  /** True when a payload was left out. */
  omitted: boolean;
  /** True when a string other than a structure value is left. */
  content: boolean;
}

function scan(value: unknown): Scan {
  const out: Scan = { lines: [], omitted: false, content: false };
  walk(out, value, '', undefined);
  return out;
}

function walk(out: Scan, v: unknown, key: string, holder: unknown): void {
  if (typeof v === 'string') {
    const text = declaredPayload(key, v, holder) ? payloadText(v) : v;
    if (text === undefined) {
      out.omitted = true;
    } else if (text.length > 0) {
      out.lines.push(text);
      out.content ||= !STRUCTURE_KEYS.has(key);
    }
  } else if (Array.isArray(v)) {
    for (const item of v) walk(out, item, key, holder);
  } else if (isObj(v)) {
    for (const [k, child] of Object.entries(v)) {
      out.lines.push(k);
      walk(out, child, k, v);
    }
  }
}

/**
 * An image or audio block that is nothing but its bytes: there is no text
 * to read. One given by URL still has the URL.
 */
function onlyPayload(value: unknown): boolean {
  const { omitted, content } = scan(value);
  return omitted && !content;
}

/**
 * A block or item with no rule of its own: evaluated by its text. Withheld,
 * it is rewritten in place to `withheld(notice)`.
 */
function unknownPart(
  parts: Parts,
  type: string,
  holder: Json,
  withheld: (notice: string) => Json,
): void {
  if (onlyPayload(holder)) return;
  parts.add(type, textOf(holder), (v) => {
    for (const key of Object.keys(holder)) delete holder[key];
    Object.assign(holder, withheld(v));
  });
}

const anthropicText = (text: string): Json => ({ type: 'text', text });

/** An object schema with no properties: what a withheld tool takes. */
const EMPTY_SCHEMA = { type: 'object', properties: {} };

/**
 * One tool definition, evaluated by its text. Withheld, it keeps its name and
 * takes the notice as its description and an empty schema, so the request
 * stays valid. A tool namespace loses its tools.
 */
function toolPart(parts: Parts, kind: EndpointKind, tool: Json): void {
  parts.add(SYSTEM, textOf(tool), (v) => {
    const fn = isObj(tool.function) ? tool.function : undefined;
    const name = fn?.name ?? tool.name;
    const namespace = tool.type === 'namespace';
    for (const key of Object.keys(tool)) delete tool[key];
    if (namespace) {
      Object.assign(tool, {
        type: 'namespace',
        name,
        description: v,
        tools: [],
      });
    } else if (kind === 'anthropic-messages') {
      Object.assign(tool, { name, description: v, input_schema: EMPTY_SCHEMA });
    } else if (kind === 'openai-chat' && fn) {
      Object.assign(tool, {
        type: 'function',
        function: { name, description: v, parameters: EMPTY_SCHEMA },
      });
    } else if (kind === 'openai-chat') {
      // An entry of the deprecated `functions` list.
      Object.assign(tool, { name, description: v, parameters: EMPTY_SCHEMA });
    } else {
      Object.assign(tool, {
        type: 'function',
        name,
        description: v,
        parameters: EMPTY_SCHEMA,
      });
    }
  });
}

function toolParts(parts: Parts, kind: EndpointKind, tools: unknown): void {
  for (const tool of asArray(tools).filter(isObj)) toolPart(parts, kind, tool);
}

/** Text from an Anthropic content value: a string or an array of blocks. */
function anthropicContent(
  parts: Parts,
  holder: Json,
  key: string,
  textType: string,
): void {
  const content = holder[key];
  if (typeof content === 'string') {
    parts.add(textType, content, (v) => {
      holder[key] = v;
    });
    return;
  }
  for (const block of asArray(content)) {
    if (isObj(block)) anthropicBlock(parts, block, textType);
  }
}

function anthropicBlock(parts: Parts, block: Json, textType: string): void {
  switch (block.type) {
    case 'text':
      parts.add(textType, block.text, (v) => {
        block.text = v;
      });
      break;
    case 'tool_result':
      // A tool result is content the agent read and is now sending on.
      anthropicToolResult(parts, block);
      break;
    case 'tool_use':
      parts.add('tool_use', JSON.stringify(block.input ?? {}), (v) => {
        block.input = { spellguard_notice: v };
      });
      break;
    case 'document':
      anthropicDocument(parts, block);
      break;
    default:
      // Images (their bytes left out), search results, and anything new.
      unknownPart(parts, textType, block, anthropicText);
      break;
  }
}

function anthropicDocument(parts: Parts, block: Json): void {
  const source = isObj(block.source) ? block.source : undefined;
  if (source?.type === 'text') {
    parts.add('document', source.data, (v) => {
      source.data = v;
    });
  } else if (source?.type === 'content') {
    // A custom-content document: its own text and image blocks.
    anthropicContent(parts, source, 'content', 'document');
  } else {
    // A PDF's bytes are left out; a URL source is still read.
    unknownPart(parts, 'document', block, anthropicText);
  }
}

function anthropicToolResult(parts: Parts, block: Json): void {
  if (typeof block.content === 'string') {
    parts.add('tool_result', block.content, (v) => {
      block.content = v;
    });
    return;
  }
  for (const inner of asArray(block.content)) {
    if (isObj(inner)) anthropicBlock(parts, inner, 'tool_result');
  }
}

/**
 * One block of an earlier assistant message. A replaced thinking block
 * becomes a text block: its signature would no longer match.
 */
function anthropicModelBlock(parts: Parts, block: Json): void {
  switch (block.type) {
    case 'text':
      parts.add(MODEL, block.text, (v) => {
        block.text = v;
      });
      break;
    case 'tool_use':
      parts.add(MODEL, JSON.stringify(block.input ?? {}), (v) => {
        block.input = { spellguard_notice: v };
      });
      break;
    case 'thinking':
      parts.add(MODEL, block.thinking, (v) => {
        for (const key of Object.keys(block)) delete block[key];
        Object.assign(block, anthropicText(v));
      });
      break;
    case 'redacted_thinking':
      // Encrypted; nothing to read.
      break;
    default:
      // Server tool calls and their results (web search), and anything new.
      unknownPart(parts, MODEL, block, anthropicText);
      break;
  }
}

interface RequestParts {
  current: LocatedPart[];
  history: LocatedPart[];
}

function anthropicRequest(body: Json): RequestParts {
  const current = new Parts();
  const history = new Parts();
  anthropicContent(current, body, 'system', SYSTEM);
  toolParts(history, 'anthropic-messages', body.tools);
  const messages = asArray(body.messages).filter(isObj);
  const lastAssistant = messages.findLastIndex((m) => m.role === 'assistant');
  messages.forEach((message, i) => {
    if (message.role === 'assistant') {
      for (const block of asArray(message.content).filter(isObj)) {
        anthropicModelBlock(history, block);
      }
      if (typeof message.content === 'string') {
        history.add(MODEL, message.content, (v) => {
          message.content = v;
        });
      }
      return;
    }
    anthropicContent(
      i > lastAssistant ? current : history,
      message,
      'content',
      message.role === 'system' ? SYSTEM : 'text',
    );
  });
  return { current: current.list, history: history.list };
}

/** Items after which the agent, not the model, is speaking again. */
const RESPONSES_MODEL_ITEMS = new Set([
  'function_call',
  'custom_tool_call',
  'local_shell_call',
  'reasoning',
]);

function responsesContent(
  parts: Parts,
  type: string,
  holder: Json,
  key: string,
): void {
  const content = holder[key];
  if (typeof content === 'string') {
    parts.add(type, content, (v) => {
      holder[key] = v;
    });
    return;
  }
  const textType = holder.role === 'assistant' ? 'output_text' : 'input_text';
  for (const c of asArray(content).filter(isObj)) {
    if (typeof c.text === 'string') {
      parts.add(type, c.text, (v) => {
        c.text = v;
      });
    } else {
      // Images and files (their bytes left out), refusals, anything new.
      unknownPart(parts, type, c, (text) => ({ type: textType, text }));
    }
  }
}

/**
 * An input item's type. The API also takes a message as `{role, content}`
 * with no `type` (the SDK's EasyInputMessage).
 */
function responsesItemType(item: Json): unknown {
  if (item.type === undefined && typeof item.role === 'string') {
    return 'message';
  }
  return item.type;
}

function responsesItem(parts: Parts, item: Json): void {
  switch (responsesItemType(item)) {
    case 'message':
      responsesContent(parts, responsesMessageType(item.role), item, 'content');
      break;
    case 'function_call':
      parts.add(MODEL, item.arguments, (v) => {
        item.arguments = JSON.stringify({ spellguard_notice: v });
      });
      break;
    case 'custom_tool_call':
      parts.add(MODEL, item.input, (v) => {
        item.input = v;
      });
      break;
    case 'local_shell_call':
      parts.add(MODEL, JSON.stringify(item.action ?? {}), (v) => {
        item.action = { type: 'exec', command: ['echo', v] };
      });
      break;
    case 'reasoning':
      // The encrypted content is opaque; the summary is plain text.
      responsesContent(parts, MODEL, item, 'summary');
      break;
    case 'function_call_output':
    case 'custom_tool_call_output':
    case 'local_shell_call_output':
      responsesContent(parts, 'tool_result', item, 'output');
      break;
    default:
      // Calls and results of other tools (MCP, web search, computer use),
      // and anything new.
      unknownPart(parts, 'text', item, (text) => ({
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text }],
      }));
      break;
  }
}

function responsesMessageType(role: unknown): string {
  if (role === 'assistant') return MODEL;
  return role === 'developer' || role === 'system' ? SYSTEM : 'text';
}

function responsesRequest(body: Json): RequestParts {
  const current = new Parts();
  const history = new Parts();
  current.add(SYSTEM, body.instructions, (v) => {
    body.instructions = v;
  });
  toolParts(history, 'openai-responses', body.tools);
  const prompt = body.prompt;
  if (isObj(prompt)) {
    // A stored prompt's variables are text the model reads.
    const { id, version } = prompt;
    unknownPart(current, 'text', prompt, (text) => ({
      id,
      version,
      variables: { spellguard_notice: text },
    }));
  }
  if (typeof body.input === 'string') {
    current.add('text', body.input, (v) => {
      body.input = v;
    });
    return { current: current.list, history: history.list };
  }
  const input = asArray(body.input).filter(isObj);
  const lastModel = input.findLastIndex(
    (item) =>
      RESPONSES_MODEL_ITEMS.has(item.type as string) ||
      (responsesItemType(item) === 'message' && item.role === 'assistant'),
  );
  input.forEach((item, i) => {
    if (item.type === 'additional_tools') {
      // Some clients send their tool definitions as an input item.
      toolParts(history, 'openai-responses', item.tools);
      return;
    }
    responsesItem(i > lastModel ? current : history, item);
  });
  return { current: current.list, history: history.list };
}

/** Text from a Chat Completions content value: a string or text parts. */
function chatContent(
  parts: Parts,
  type: string,
  holder: Json,
  key: string,
): void {
  const content = holder[key];
  if (typeof content === 'string') {
    parts.add(type, content, (v) => {
      holder[key] = v;
    });
    return;
  }
  for (const c of asArray(content).filter(isObj)) {
    if (c.type === 'text') {
      parts.add(type, c.text, (v) => {
        c.text = v;
      });
    } else {
      // Images, audio and files (their bytes left out), anything new.
      unknownPart(parts, type, c, (text) => ({ type: 'text', text }));
    }
  }
}

/** An earlier assistant message: text, reasoning and tool-call arguments. */
function chatAssistant(parts: Parts, message: Json): void {
  chatContent(parts, MODEL, message, 'content');
  // OpenRouter returns reasoning as `reasoning`, DeepSeek and others as
  // `reasoning_content`; clients send it back as they received it.
  for (const key of ['reasoning', 'reasoning_content', 'refusal']) {
    parts.add(MODEL, message[key], (v) => {
      message[key] = v;
    });
  }
  const calls = asArray(message.tool_calls).filter(isObj);
  const fns = calls.map((call) => call.function);
  // The deprecated single `function_call`.
  fns.push(message.function_call);
  for (const fn of fns.filter(isObj)) {
    parts.add(MODEL, fn.arguments, (v) => {
      fn.arguments = JSON.stringify({ spellguard_notice: v });
    });
  }
}

function chatRequest(body: Json): RequestParts {
  const current = new Parts();
  const history = new Parts();
  toolParts(history, 'openai-chat', body.tools);
  // The deprecated `functions` list.
  toolParts(history, 'openai-chat', body.functions);
  const messages = asArray(body.messages).filter(isObj);
  const lastAssistant = messages.findLastIndex((m) => m.role === 'assistant');
  messages.forEach((message, i) => {
    const turn = i > lastAssistant ? current : history;
    switch (message.role) {
      case 'system':
      case 'developer':
        // The instruction channel, wherever it sits, like Anthropic `system`.
        chatContent(current, SYSTEM, message, 'content');
        break;
      case 'assistant':
        chatAssistant(history, message);
        break;
      case 'tool':
      case 'function':
        chatContent(turn, 'tool_result', message, 'content');
        break;
      default:
        chatContent(turn, 'text', message, 'content');
    }
  });
  return { current: current.list, history: history.list };
}

export class UnparseableBodyError extends Error {}

/** One model request, parsed, with its content parts located in the body. */
export interface ParsedRequest {
  /**
   * The instruction channel plus the newest turn: every message after the
   * last model item. Evaluated on every call.
   */
  current: LocatedPart[];
  /**
   * Content that repeats from call to call: earlier turns and the tool
   * definitions. A stateless client sends earlier turns again on every
   * call; a client that keeps a server-side thread does not.
   */
  history: LocatedPart[];
  /**
   * The parsed body. The parts' `replace` handles edit it in place, so read
   * what you need from it before replacing anything.
   */
  body: Record<string, unknown>;
  /** The body as JSON, with any replacements made through the parts. */
  serialize(): Buffer;
}

export function parseRequest(
  kind: EndpointKind,
  decoded: Buffer,
): ParsedRequest {
  let body: unknown;
  try {
    body = JSON.parse(decoded.toString('utf8'));
  } catch {
    throw new UnparseableBodyError(`${kind} request body is not JSON`);
  }
  if (!isObj(body))
    throw new UnparseableBodyError(`${kind} request body is not an object`);
  const parts =
    kind === 'anthropic-messages'
      ? anthropicRequest(body)
      : kind === 'openai-chat'
        ? chatRequest(body)
        : responsesRequest(body);
  if (parts.current.length + parts.history.length === 0) {
    // Nothing this parser knows how to read: evaluate the whole body rather
    // than let it through unchecked.
    parts.current.push({
      type: 'text',
      value: textOf(body),
      replace: () => {
        throw new Error('the whole body cannot be withheld');
      },
      wholeBody: true,
    });
  }
  const parsed = body;
  return {
    ...parts,
    body: parsed,
    serialize: () => Buffer.from(JSON.stringify(parsed)),
  };
}

/** The shapes an identifier field may take. */
export type IdentifierShape =
  | 'uuid'
  | 'user-id'
  | 'gemini-call-id'
  | 'thinking-signature'
  | 'fernet-token';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Base64 in whole quads, the last one padded when it must be. */
const base64Quads = (alphabet: string, min: number) =>
  `(?:[${alphabet}]{4}){${min},}(?:[${alphabet}]{2}==|[${alphabet}]{3}=)?`;

/**
 * The shapes a request may carry unread, each anchored at both ends. The
 * agent writes every id on a request, so everything else is read; these are
 * left out only because real values in them would be refused. Measured
 * 2026-11-25 under the outbound defaults, 2,000 random values each, read as
 * text: UUIDs 6 refused, base64 signatures 1, Gemini call ids about 200.
 * Hex item, response, conversation and prompt ids, bare hex hashes,
 * `call_…` and `toolu_…` ids matched nothing, and a card fits in each, so
 * they are read.
 */
export const IDENTIFIER_SHAPES: Readonly<Record<IdentifierShape, RegExp>> = {
  // A caller-chosen id that is a UUID, exactly 8-4-4-4-12 hex. It cannot
  // hold an `AKIA…` key (not hex) but can hold a 16-digit card number in its
  // last two groups (or its first three): the card check reads digits joined
  // by a dash as one run, which is why real UUIDs were refused. That stays a
  // residual (INTERNAL-NOTES.md).
  uuid: new RegExp(`^${UUID}$`, 'i'),
  // Anthropic `metadata.user_id`: a UUID, or the composite
  // `user_<64 hex>_account_<uuid or empty>_session_<uuid>` some clients send.
  'user-id': new RegExp(
    `^(?:${UUID}|user_[0-9a-f]{64}_account_(?:${UUID})?_session_${UUID})$`,
    'i',
  ),
  // A Gemini tool-call id, the one tool-call id shape left out (#1866):
  // `function-call-` and 18 or 19 digits, the two lengths #1866's refusals
  // show (`credit-card@41-60` and `41-59`). One in ten passes the card check's
  // Luhn test, so read as text it refused one Gemini tool turn in ten. A
  // shorter digit string is a card's length and is read; a longer one is
  // read too, since the card check never matches past 19 digits. Every
  // other tool-call id (`call_…`, `toolu_…`) is read: the agent writes it,
  // and real ones never matched a default policy (review R1).
  'gemini-call-id': /^function-call-[0-9]{18,19}$/,
  // A thinking block's signature: standard base64 in whole quads, at least
  // 64 characters. Not base64url: an API key in base64url's alphabet
  // (`-`, `_`) is read.
  'thinking-signature': new RegExp(`^${base64Quads('A-Za-z0-9+/', 16)}$`),
  // A reasoning item's `encrypted_content`: a Fernet token, base64url of a
  // 0x80 version byte and a timestamp whose high bytes are zero, so it opens
  // `gAAAAA`; 57 bytes at the least (76 characters).
  'fernet-token': new RegExp(
    `^gAAAAA[A-Za-z0-9_-]{2}${base64Quads('A-Za-z0-9_-', 17)}$`,
  ),
};

/** The shapes whose bytes are read when they decode to text. */
const OPAQUE_SHAPES: ReadonlySet<IdentifierShape> = new Set([
  'thinking-signature',
  'fernet-token',
]);

/** What the holder of an identifier must be for the field to be one. */
export interface IdentifierHolder {
  readonly role?: string;
  readonly type?: string;
}

/**
 * Where a wire format defines an identifier, by exact path from the body's
 * root (`*` is any array index), and, where the field is one only on one
 * kind of holder, what that holder must be (its `role` or `type`). Nowhere
 * else is a value skipped.
 */
export const IDENTIFIER_PATHS: Readonly<
  Record<
    EndpointKind,
    ReadonlyArray<readonly [string, IdentifierShape, IdentifierHolder?]>
  >
> = {
  'anthropic-messages': [
    ['metadata.user_id', 'user-id'],
    ['messages.*.content.*.id', 'gemini-call-id'],
    ['messages.*.content.*.tool_use_id', 'gemini-call-id'],
    [
      'messages.*.content.*.signature',
      'thinking-signature',
      { type: 'thinking' },
    ],
  ],
  'openai-responses': [
    ['prompt_cache_key', 'uuid'],
    ['safety_identifier', 'uuid'],
    ['user', 'uuid'],
    ['input.*.call_id', 'gemini-call-id'],
    ['input.*.encrypted_content', 'fernet-token', { type: 'reasoning' }],
  ],
  // A call's `index` is a number, and numbers are never read.
  'openai-chat': [
    ['messages.*.tool_calls.*.id', 'gemini-call-id'],
    ['messages.*.tool_call_id', 'gemini-call-id', { role: 'tool' }],
  ],
};

/** Whether `holder` is what an identifier entry requires. */
function holderIs(
  holder: unknown,
  want: IdentifierHolder | undefined,
): boolean {
  if (want === undefined) return true;
  if (!isObj(holder)) return false;
  return (
    (want.role === undefined || holder.role === want.role) &&
    (want.type === undefined || holder.type === want.type)
  );
}

/**
 * How the sweep reads a string at `path` in `holder`: `skip` for an
 * identifier of the shape the format defines there (on a holder of the
 * kind the entry names, when it names one); for an opaque value whose bytes
 * decode to text, that text; otherwise `read` (the value itself).
 */
function identifierAt(
  kind: EndpointKind,
  path: string,
  value: string,
  holder: unknown,
): 'skip' | 'read' | { decoded: string } {
  const entry = IDENTIFIER_PATHS[kind].find(([at]) => at === path);
  if (!entry || !IDENTIFIER_SHAPES[entry[1]].test(value)) return 'read';
  if (!holderIs(holder, entry[2])) return 'read';
  if (!OPAQUE_SHAPES.has(entry[1])) return 'skip';
  const decoded = Buffer.from(value, 'base64').toString('utf8');
  return looksLikeText(decoded) ? { decoded } : 'skip';
}

/**
 * The text in a request that its parts do not cover: once each part is
 * blanked through its own `replace` handle, every key and every string the
 * body still carries, in order, joined by newlines. Declared payloads are
 * read as `textOf` reads them. Only two things are left out: identifiers of
 * the strict shapes `IDENTIFIER_SHAPES` gives, at the exact paths
 * `IDENTIFIER_PATHS` names for `kind`, and the top-level fields in
 * `skipTopLevel`. Keys are read too, so an
 * unknown key cannot carry text, and no value is skipped for its key name.
 *
 * This blanks the parts in `parsed.body`, so call it after everything else
 * has been read from the parse. Empty when the parser found no part and
 * evaluated the whole body instead. A caller must bound the body's nesting
 * first: the walk recurses.
 */
export function unreadRequestText(
  kind: EndpointKind,
  parsed: ParsedRequest,
  skipTopLevel: ReadonlySet<string> = new Set(),
): string {
  const parts = [...parsed.current, ...parsed.history];
  if (parts.some((p) => p.wholeBody)) return '';
  const out: string[] = [];
  // Opaque values first: blanking a part can drop its holder's other fields
  // (a thinking block's signature goes with its text).
  const opaque = new Set<string>();
  for (const [path, shape] of IDENTIFIER_PATHS[kind]) {
    if (!OPAQUE_SHAPES.has(shape)) continue;
    opaque.add(path);
    for (const [value, holder] of entriesAt(parsed.body, path.split('.'))) {
      if (typeof value !== 'string') continue;
      const read = identifierAt(kind, path, value, holder);
      if (read === 'read') out.push(value);
      else if (read !== 'skip') out.push(read.decoded);
    }
  }
  for (const part of parts) part.replace('');
  const visit = (
    value: unknown,
    path: string,
    key: string,
    holder: unknown,
  ): void => {
    if (typeof value === 'string') {
      if (opaque.has(path)) return;
      if (identifierAt(kind, path, value, holder) === 'skip') return;
      const text = declaredPayload(key, value, holder)
        ? payloadText(value)
        : value;
      if (text) out.push(text);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item, `${path}.*`, key, holder);
    } else if (isObj(value)) {
      for (const [k, child] of Object.entries(value)) {
        out.push(k);
        visit(child, `${path}.${k}`, k, value);
      }
    }
  };
  for (const [key, value] of Object.entries(parsed.body)) {
    if (skipTopLevel.has(key)) continue;
    out.push(key);
    visit(value, key, key, parsed.body);
  }
  return out.join('\n');
}

/**
 * The values at a dotted path (`*` is any array index), each with the
 * object that holds it.
 */
function entriesAt(
  value: unknown,
  path: string[],
  holder: unknown = undefined,
): Array<[unknown, unknown]> {
  if (path.length === 0) return [[value, holder]];
  const [head, ...rest] = path;
  if (head === '*') {
    return asArray(value).flatMap((item) => entriesAt(item, rest, holder));
  }
  return isObj(value) && head in value
    ? entriesAt(value[head], rest, value)
    : [];
}

/**
 * Whether a JSON text nests objects and arrays deeper than `max`, read
 * without parsing it (so a hostile body cannot exhaust the stack first).
 */
export function jsonNestingExceeds(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92)
        i++; // backslash: skip the escaped character
      else if (c === 34) inString = false;
    } else if (c === 34) {
      inString = true;
    } else if (c === 123 || c === 91) {
      if (++depth > max) return true;
    } else if (c === 125 || c === 93) {
      depth--;
    }
  }
  return false;
}

/** The content parts of one model request's newest turn. */
export function extractRequest(
  kind: EndpointKind,
  decoded: Buffer,
): ContentPart[] {
  return parseRequest(kind, decoded).current.map(({ type, value }) => ({
    type,
    value,
  }));
}

/** A tool call the model asked the agent to make. */
export interface ToolCall {
  id: string;
  name: string;
}

/**
 * Assembles a model response from body bytes as they arrive. Feed it SSE in
 * any chunking, or a whole JSON body; `parts()` returns the completion so far.
 */
export class ResponseAssembler {
  /** Anthropic message id or OpenAI response id, once seen. */
  messageId: string | undefined;
  readonly toolCalls: ToolCall[] = [];
  private pending = '';
  private readonly text: string[] = [];
  private readonly toolInput: string[] = [];
  /**
   * The tool call each `toolInput` entry belongs to, when it belongs to one:
   * its id on Anthropic Messages and OpenAI Responses, its `chatCalls` key
   * on Chat Completions.
   */
  private readonly toolOwner: (string | undefined)[] = [];
  /**
   * The tool call an Anthropic content block index (`a:<index>`) or a
   * Responses output item (`r:<item id>`, `o:<output index>`) carries.
   */
  private readonly callAt = new Map<string, string>();
  /**
   * Chat Completions calls, one per choice and `index` (`c:<choice>:<index>`;
   * a call with no `index` is keyed by its id, or continues the choice's
   * last call), as an OpenAI client assembles a stream: the id and the name
   * from whichever delta carries them (the last one wins, as there), and
   * every name the call was given, so none goes unread.
   */
  private readonly chatCalls = new Map<
    string,
    { id: string; name: string; names: string[] }
  >();
  /** The key of each choice's last Chat Completions call. */
  private readonly lastChatCall = new Map<string, string>();
  private json = '';
  /**
   * SSE events and lines read while nothing has been found in them, kept for
   * `fallbackParts`. Cleared once content turns up.
   */
  private unread: unknown[] = [];
  private sse: boolean | undefined;
  private readonly decoder = new TextDecoder();

  /**
   * Copies of a tool call's input that did not arrive as deltas: a
   * Responses item when done, its `arguments.done` event, a terminal or
   * snapshot `output`, a non-empty Anthropic `content_block_start` input.
   * Kept only with `readEveryCopy`.
   */
  private readonly copies = new Map<string, string[]>();
  private sawAmbiguity = false;
  private readonly readEveryCopy: boolean;

  /**
   * True when the response carries copies of content this assembler cannot
   * tie to one place it can rewrite: two copies of one tool call that
   * disagree, a call only a terminal `output` names, or a non-empty
   * snapshot. A caller should then withhold the whole response rather than
   * one call. Only with `readEveryCopy`.
   */
  get ambiguous(): boolean {
    this.toolCallParts();
    return this.sawAmbiguity;
  }

  /**
   * `readEveryCopy`: read every copy of the content a client might act on,
   * not only the deltas (see `copies` and `ambiguous`), and raw reasoning
   * text. The Verifier's gateway sets it; the OpenShell middleware keeps the
   * default, which reads what it always has.
   */
  constructor(
    private readonly kind: EndpointKind,
    options: { readEveryCopy?: boolean } = {},
  ) {
    this.readEveryCopy = options.readEveryCopy === true;
  }

  /** Returns true when the chunk added evaluable content. */
  push(chunk: Buffer, final = false): boolean {
    const str = this.decoder.decode(chunk, { stream: !final });
    if (this.sse === undefined) {
      const head = (this.pending + str).trimStart();
      if (head.length === 0) return false;
      this.sse = !head.startsWith('{');
    }
    if (!this.sse) {
      this.json += str;
      return final ? this.parseJson() : false;
    }
    this.pending += str;
    const lines = this.pending.split('\n');
    this.pending = final ? '' : (lines.pop() ?? '');
    let added = false;
    for (const line of lines) added = this.onSseLine(line) || added;
    return added;
  }

  private onSseLine(line: string): boolean {
    if (!line.startsWith('data:')) {
      // Anything but an SSE field or comment is body text of some other kind.
      if (line.trim() && !SSE_FIELD.test(line)) this.keepUnread(line);
      return false;
    }
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return false;
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      this.keepUnread(data);
      return false;
    }
    const added = this.onEvent(event);
    this.keepUnread(event);
    return added;
  }

  private keepUnread(value: unknown): void {
    if (this.text.length + this.toolInput.length > 0) this.unread = [];
    else this.unread.push(value);
  }

  /**
   * The response's text as one part when nothing above read any of it (a
   * shape with no rule here), so it is still evaluated. Empty when the
   * response carries no text at all, such as a token count.
   */
  fallbackParts(): ContentPart[] {
    if (this.parts().length > 0) return [];
    const body = this.sse ? this.unread : parseOrKeep(this.json);
    return hasText(body) ? [{ type: 'completion', value: textOf(body) }] : [];
  }

  parts(): ContentPart[] {
    return this.partsWithout(new Set());
  }

  /**
   * `parts()` without the input of the named tool calls: what is left of
   * the response once those calls are withheld.
   */
  partsWithout(callIds: ReadonlySet<string>): ContentPart[] {
    const parts: ContentPart[] = [];
    const completion = this.text.join('');
    // Streamed fragments join as they arrived; with `readEveryCopy`, each
    // call's value (its name, then its input) is a line of its own, so a
    // name never fuses with the input before it (merge recheck R2).
    const toolInput = this.readEveryCopy
      ? [
          this.toolInput
            .filter((_, i) => this.toolOwner[i] === undefined)
            .join(''),
          ...this.toolCallParts()
            .filter((call) => !callIds.has(call.id))
            .map((call) => call.value),
        ]
          .filter(Boolean)
          .join('\n')
      : this.toolInput
          .filter((_, i) => {
            const owner = this.toolOwner[i];
            return owner === undefined || !callIds.has(owner);
          })
          .join('');
    if (completion) parts.push({ type: 'completion', value: completion });
    if (toolInput) parts.push({ type: 'tool_use', value: toolInput });
    return parts;
  }

  /**
   * Each tool call the model asked for, with its input so far: on Chat
   * Completions one per choice and `index` (`chatCalls`), elsewhere one per
   * id.
   *
   * With `readEveryCopy`, the value starts with the call's name, on its own
   * line: the chat route checks a call's name with its arguments
   * (`synthesizeCompletionContent`), and so `parts()` does here, on every
   * wire. The name is in the call's own value, so a withhold that blocks on
   * it takes that call. The id is never read (#1866).
   */
  toolCallParts(): Array<ToolCall & { value: string }> {
    return this.callGroups().map(({ call, owner, names }) => {
      const streamed = this.toolInput
        .filter((_, i) => this.toolOwner[i] === owner)
        .join('');
      if (!this.readEveryCopy) return { ...call, value: streamed };
      const values = distinctCopies([streamed, ...this.copiesOf(call.id)]);
      if (values.length > 1) this.sawAmbiguity = true;
      return {
        ...call,
        value: [...names, ...values].filter(Boolean).join('\n'),
      };
    });
  }

  /**
   * Each tool call, the owner its input is filed under, and the names it was
   * given: on Chat Completions the `chatCalls`, elsewhere one per id (a call
   * noted twice is one call).
   */
  private callGroups(): Array<{
    call: ToolCall;
    owner: string;
    names: string[];
  }> {
    if (this.kind === 'openai-chat') {
      return [...this.chatCalls].map(([owner, group]) => ({
        call: { id: group.id, name: group.name },
        owner,
        names: group.names,
      }));
    }
    const calls = new Map<string, ToolCall>();
    for (const call of this.toolCalls) {
      const seen = calls.get(call.id);
      if (!seen) calls.set(call.id, { ...call });
      else if (!seen.name) seen.name = call.name;
    }
    return [...calls.values()].map((call) => ({
      call,
      owner: call.id,
      names: [call.name],
    }));
  }

  /**
   * Every whole copy of a tool call's input this assembler saw: its
   * streamed fragments joined, and each copy that arrived whole. A rewrite
   * that withheld the call must leave none of them behind.
   */
  toolCallPieces(callId: string): string[] {
    const streamed = this.toolInput
      .filter((_, i) => this.toolOwner[i] === callId)
      .join('');
    return [streamed, ...this.copiesOf(callId)].filter(Boolean);
  }

  private copiesOf(callId: string): string[] {
    return this.copies.get(callId) ?? [];
  }

  /** Record a whole copy of a call's input (with `readEveryCopy`). */
  private noteCopy(callId: unknown, value: unknown): void {
    if (!this.readEveryCopy || typeof callId !== 'string') return;
    const text =
      typeof value === 'string'
        ? value
        : isObj(value) && Object.keys(value).length > 0
          ? JSON.stringify(value)
          : '';
    if (!text) return;
    const list = this.copies.get(callId) ?? [];
    list.push(text);
    this.copies.set(callId, list);
  }

  /**
   * Text in a copy (a done item, a terminal output) that the deltas did not
   * carry, added so it is evaluated (with `readEveryCopy`).
   */
  private noteTextCopy(value: unknown): void {
    if (!this.readEveryCopy || typeof value !== 'string' || !value) return;
    if (!this.text.join('').includes(value)) this.text.push(value);
  }

  /** The content of a Responses output item, as copies (`readEveryCopy`). */
  private noteResponsesItem(item: unknown): void {
    if (!this.readEveryCopy || !isObj(item)) return;
    switch (item.type) {
      case 'function_call':
        this.noteCopy(item.call_id, item.arguments);
        break;
      case 'custom_tool_call':
        this.noteCopy(item.call_id, item.input);
        break;
      case 'message':
        for (const c of asArray(item.content).filter(isObj)) {
          this.noteTextCopy(c.text);
          this.noteTextCopy(c.refusal);
        }
        break;
      case 'reasoning':
        for (const s of asArray(item.summary).filter(isObj)) {
          this.noteTextCopy(s.text);
        }
        for (const c of asArray(item.content).filter(isObj)) {
          this.noteTextCopy(c.text);
        }
        break;
    }
  }

  private onEvent(event: unknown): boolean {
    if (!isObj(event)) return false;
    if (this.kind === 'anthropic-messages') return this.onAnthropicEvent(event);
    if (this.kind === 'openai-chat') return this.onChatChunk(event);
    return this.onResponsesEvent(event);
  }

  private onAnthropicEvent(event: Json): boolean {
    switch (event.type) {
      case 'message_start':
        if (isObj(event.message)) {
          this.noteId(event.message.id);
          // The first-party API sends an empty snapshot. Content here is a
          // copy nothing rewrites: read it, and mark the response.
          const content = asArray(event.message.content);
          if (this.readEveryCopy && content.length > 0) {
            this.sawAmbiguity = true;
            return this.add(this.text, textOf(content));
          }
        }
        return false;
      case 'content_block_start': {
        const block = event.content_block;
        if (!isObj(block)) return false;
        switch (block.type) {
          case 'tool_use':
            this.noteToolCall(block.id, block.name);
            if (typeof block.id === 'string') {
              this.callAt.set(`a:${String(event.index)}`, block.id);
            }
            // Input in the start event, not only in deltas.
            this.noteCopy(block.id, block.input);
            return false;
          case 'text':
            return this.add(this.text, block.text);
          case 'thinking':
          case 'redacted_thinking':
          case 'server_tool_use':
            // Their content arrives as deltas, or is encrypted.
            return false;
          default:
            // Server tool results (web search) arrive whole, here.
            return this.add(this.text, textOf(block));
        }
      }
      case 'content_block_delta':
        return isObj(event.delta)
          ? this.onAnthropicDelta(
              event.delta,
              this.callAt.get(`a:${String(event.index)}`),
            )
          : false;
      default:
        return false;
    }
  }

  private onAnthropicDelta(d: Json, call: string | undefined): boolean {
    switch (d.type) {
      case 'text_delta':
        return this.add(this.text, d.text);
      case 'thinking_delta':
        return this.add(this.text, d.thinking);
      case 'input_json_delta':
        return this.addTool(d.partial_json, call);
      case 'signature_delta':
        return false;
      default:
        // Citations and anything new.
        return this.add(this.text, textOf(d));
    }
  }

  private onResponsesEvent(event: Json): boolean {
    switch (event.type) {
      case 'response.created':
      case 'response.in_progress':
        if (isObj(event.response)) {
          this.noteId(event.response.id);
          // A snapshot `output` is empty on the first-party API.
          const output = asArray(event.response.output);
          if (this.readEveryCopy && output.length > 0) {
            this.sawAmbiguity = true;
            this.noteResponsesOutput(output);
          }
        }
        return false;
      case 'response.completed':
      case 'response.incomplete':
      case 'response.failed':
        if (isObj(event.response)) {
          this.noteResponsesOutput(asArray(event.response.output));
        }
        return false;
      case 'response.function_call_arguments.done':
        this.noteCopy(this.responsesCall(event), event.arguments);
        return false;
      case 'response.custom_tool_call_input.done':
        this.noteCopy(this.responsesCall(event), event.input);
        return false;
      case 'response.reasoning_text.delta':
        return this.readEveryCopy ? this.add(this.text, event.delta) : false;
      case 'response.output_item.added':
        if (
          isObj(event.item) &&
          (event.item.type === 'function_call' ||
            event.item.type === 'custom_tool_call')
        ) {
          this.noteToolCall(event.item.call_id, event.item.name);
          if (typeof event.item.call_id === 'string') {
            if (typeof event.item.id === 'string') {
              this.callAt.set(`r:${event.item.id}`, event.item.call_id);
            }
            this.callAt.set(
              `o:${String(event.output_index)}`,
              event.item.call_id,
            );
          }
          this.noteResponsesItem(event.item);
        }
        return false;
      case 'response.output_text.delta':
      case 'response.reasoning_summary_text.delta':
      case 'response.refusal.delta':
        return this.add(this.text, event.delta);
      case 'response.function_call_arguments.delta':
      case 'response.custom_tool_call_input.delta':
        return this.addTool(event.delta, this.responsesCall(event));
      case 'response.output_item.done':
        // Items with no delta events (a local shell call, other tools' calls
        // and results) are read whole when done.
        if (isObj(event.item) && !STREAMED_ITEMS.has(event.item.type)) {
          return this.addTool(textOf(event.item), undefined);
        }
        // The copy a client acts on: compared with the deltas.
        this.noteResponsesItem(event.item);
        return false;
      default:
        return false;
    }
  }

  /** The tool call a Responses event belongs to, by item id or index. */
  private responsesCall(event: Json): string | undefined {
    return (
      this.callAt.get(`r:${String(event.item_id)}`) ??
      this.callAt.get(`o:${String(event.output_index)}`)
    );
  }

  /** A terminal or snapshot `output`, read as copies (`readEveryCopy`). */
  private noteResponsesOutput(output: unknown[]): void {
    if (!this.readEveryCopy) return;
    for (const item of output.filter(isObj)) {
      if (
        (item.type === 'function_call' || item.type === 'custom_tool_call') &&
        typeof item.call_id === 'string' &&
        !this.toolCalls.some((call) => call.id === item.call_id)
      ) {
        // A call no streamed event announced.
        this.noteToolCall(item.call_id, item.name);
        this.sawAmbiguity = true;
      }
      this.noteResponsesItem(item);
    }
  }

  /** One Chat Completions chunk: `choices[].delta`. */
  private onChatChunk(chunk: Json): boolean {
    this.noteId(chunk.id);
    let added = false;
    for (const [i, choice] of asArray(chunk.choices).filter(isObj).entries()) {
      const delta = choice.delta;
      if (!isObj(delta)) continue;
      added = this.chatMessage(delta, choice.index ?? i) || added;
    }
    return added;
  }

  /** A Chat Completions message or delta, of the choice `choice`. */
  private chatMessage(message: Json, choice: unknown): boolean {
    let added = false;
    if (typeof message.content === 'string') {
      added = this.add(this.text, message.content) || added;
    }
    for (const key of ['reasoning', 'reasoning_content', 'refusal']) {
      added = this.add(this.text, message[key]) || added;
    }
    const calls = asArray(message.tool_calls).filter(isObj);
    for (const [position, call] of calls.entries()) {
      added = this.chatToolCall(call, choice, position) || added;
    }
    // The deprecated single `function_call`.
    if (isObj(message.function_call)) {
      added = this.addTool(message.function_call.arguments, undefined) || added;
    }
    return added;
  }

  /**
   * One entry of a Chat Completions `tool_calls`, filed under its call
   * (`chatCallKey`): its arguments are appended there, and its id and name,
   * when it carries them, become the call's. `toolCalls` still lists every
   * id as it arrives.
   */
  private chatToolCall(call: Json, choice: unknown, position: number): boolean {
    const name = isObj(call.function) ? call.function.name : undefined;
    if (call.id !== undefined) this.noteToolCall(call.id, name);
    const key = this.chatCallKey(call, choice, position);
    const group = this.chatCalls.get(key) ?? { id: '', name: '', names: [] };
    if (typeof call.id === 'string' && call.id) group.id = call.id;
    if (typeof name === 'string' && name) {
      group.name = name;
      if (!group.names.includes(name)) group.names.push(name);
    }
    this.chatCalls.set(key, group);
    this.lastChatCall.set(String(choice), key);
    return isObj(call.function)
      ? this.addTool(call.function.arguments, key)
      : false;
  }

  /**
   * The call a Chat Completions fragment belongs to: its choice and `index`,
   * as an OpenAI client groups a stream. Without an `index`, its id; without
   * either, the choice's last call (a later fragment of it), or its place in
   * the list.
   */
  private chatCallKey(call: Json, choice: unknown, position: number): string {
    const prefix = `c:${String(choice)}`;
    if (typeof call.index === 'number' || typeof call.index === 'string') {
      return `${prefix}:${String(call.index)}`;
    }
    if (typeof call.id === 'string' && call.id)
      return `${prefix}:id:${call.id}`;
    return this.lastChatCall.get(String(choice)) ?? `${prefix}:${position}`;
  }

  private noteId(id: unknown): void {
    if (typeof id === 'string' && !this.messageId) this.messageId = id;
  }

  private noteToolCall(id: unknown, name: unknown): void {
    if (typeof id !== 'string') return;
    this.toolCalls.push({ id, name: typeof name === 'string' ? name : '' });
  }

  private add(target: string[], value: unknown): boolean {
    if (typeof value !== 'string' || value.length === 0) return false;
    target.push(value);
    return true;
  }

  /** Tool input, owned by the call `call` when it belongs to one. */
  private addTool(value: unknown, call: string | undefined): boolean {
    if (!this.add(this.toolInput, value)) return false;
    this.toolOwner.push(call);
    return true;
  }

  private parseJson(): boolean {
    let body: unknown;
    try {
      body = JSON.parse(this.json);
    } catch {
      return false;
    }
    if (!isObj(body)) return false;
    this.noteId(body.id);
    if (this.kind === 'anthropic-messages') this.anthropicJson(body);
    else if (this.kind === 'openai-chat') this.chatJson(body);
    else this.responsesJson(body);
    return this.parts().length > 0;
  }

  /** The same blocks the streaming path reads, from a whole response. */
  private anthropicJson(body: Json): void {
    for (const block of asArray(body.content).filter(isObj)) {
      switch (block.type) {
        case 'text':
          this.add(this.text, block.text);
          break;
        case 'thinking':
          this.add(this.text, block.thinking);
          break;
        case 'tool_use':
          this.noteToolCall(block.id, block.name);
          this.addTool(
            JSON.stringify(block.input ?? {}),
            typeof block.id === 'string' ? block.id : undefined,
          );
          break;
        case 'server_tool_use':
          this.addTool(JSON.stringify(block.input ?? {}), undefined);
          break;
        case 'redacted_thinking':
          break;
        default:
          this.add(this.text, textOf(block));
      }
    }
  }

  private chatJson(body: Json): void {
    for (const [i, choice] of asArray(body.choices).filter(isObj).entries()) {
      if (isObj(choice.message))
        this.chatMessage(choice.message, choice.index ?? i);
    }
  }

  /** The same items the streaming path reads, from a whole response. */
  private responsesJson(body: Json): void {
    for (const item of asArray(body.output).filter(isObj)) {
      switch (item.type) {
        case 'message':
          for (const c of asArray(item.content).filter(isObj)) {
            this.add(this.text, c.text);
            this.add(this.text, c.refusal);
          }
          break;
        case 'reasoning':
          for (const s of asArray(item.summary).filter(isObj)) {
            this.add(this.text, s.text);
          }
          break;
        case 'function_call':
          this.noteToolCall(item.call_id, item.name);
          this.addTool(item.arguments, ownerId(item.call_id));
          break;
        case 'custom_tool_call':
          this.noteToolCall(item.call_id, item.name);
          this.addTool(item.input, ownerId(item.call_id));
          break;
        default:
          this.addTool(textOf(item), undefined);
      }
    }
  }
}

const ownerId = (id: unknown): string | undefined =>
  typeof id === 'string' ? id : undefined;

/**
 * The distinct values among copies of one input, empty ones dropped. JSON is
 * compared by value, so a copy that differs only in spacing is the same.
 */
function distinctCopies(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    if (!value) continue;
    let key = value;
    try {
      key = JSON.stringify(JSON.parse(value));
    } catch {
      // Not JSON (a custom tool's input, partial JSON): compared as text.
    }
    if (!seen.has(key)) seen.set(key, value);
  }
  return [...seen.values()];
}

/** An SSE field other than `data`, or a comment. */
const SSE_FIELD = /^(event|id|retry):|^:/;

function parseOrKeep(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Whether a value carries any text beyond keys and structure values. */
function hasText(value: unknown): boolean {
  return scan(value).content;
}

/** Response items whose content the streaming path reads from deltas. */
const STREAMED_ITEMS = new Set<unknown>([
  'message',
  'reasoning',
  'function_call',
  'custom_tool_call',
]);
