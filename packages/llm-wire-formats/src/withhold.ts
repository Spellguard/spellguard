// SPDX-License-Identifier: Apache-2.0

/**
 * Withhold individual tool calls from a model response and keep the response
 * well formed in its own wire format.
 *
 * Each withheld call is replaced, in place, by a text item carrying a notice,
 * so the client sees why and no index shifts:
 *
 * - Anthropic Messages: the `tool_use` content block becomes a `text` block at
 *   the same index. When no `tool_use` block is left, a `stop_reason` of
 *   `tool_use` becomes `end_turn`, since the client would otherwise wait for a
 *   tool result it was never asked for.
 * - OpenAI Responses: the `function_call` or `custom_tool_call` output item
 *   becomes an assistant `message` item at the same output index, in the
 *   streamed events and in the terminal response's `output`. Sequence numbers
 *   are renumbered, because the replacement has a different number of events.
 *
 * Every other frame of a stream is passed on byte for byte. OpenAI Chat
 * Completions is not handled here.
 */

import { randomUUID } from 'node:crypto';
import type { EndpointKind } from './extract';
import { type SseFrame, frameJson, sseFrame } from './sse';

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Tool call id to the notice that replaces it. */
export type WithheldCalls = ReadonlyMap<string, string>;

/** The wire formats this module can withhold a tool call from. */
export type ToolCallWire = Extract<
  EndpointKind,
  'anthropic-messages' | 'openai-responses'
>;

export function canWithholdToolCalls(kind: EndpointKind): kind is ToolCallWire {
  return kind === 'anthropic-messages' || kind === 'openai-responses';
}

const freshId = (prefix: string) =>
  `${prefix}_spellguard_${randomUUID().replaceAll('-', '')}`;

// ─── Anthropic Messages ─────────────────────────────────────────────────────

/** A stream's frames, with the named tool calls replaced by notices. */
function anthropicStream(frames: SseFrame[], withheld: WithheldCalls): string {
  const stripped = new Set<string>();
  let toolBlocks = 0;
  const out: string[] = [];
  for (const frame of frames) {
    const event = frameJson(frame);
    const index = event ? String(event.index) : '';
    switch (event?.type) {
      case 'content_block_start': {
        const block = event.content_block;
        if (!isObj(block) || block.type !== 'tool_use') break;
        toolBlocks += 1;
        const notice =
          typeof block.id === 'string' ? withheld.get(block.id) : undefined;
        if (notice === undefined) break;
        stripped.add(index);
        out.push(
          sseFrame('content_block_start', {
            type: 'content_block_start',
            index: event.index,
            content_block: { type: 'text', text: '' },
          }),
          sseFrame('content_block_delta', {
            type: 'content_block_delta',
            index: event.index,
            delta: { type: 'text_delta', text: notice },
          }),
        );
        continue;
      }
      case 'content_block_delta':
        // The withheld call's input never reaches the client.
        if (stripped.has(index)) continue;
        break;
      case 'message_delta': {
        const delta = event.delta;
        if (
          stripped.size > 0 &&
          stripped.size === toolBlocks &&
          isObj(delta) &&
          delta.stop_reason === 'tool_use'
        ) {
          out.push(
            sseFrame(frame.event, {
              ...event,
              delta: { ...delta, stop_reason: 'end_turn' },
            }),
          );
          continue;
        }
        break;
      }
    }
    out.push(frame.raw);
  }
  return out.join('');
}

function anthropicJson(body: Json, withheld: WithheldCalls): Json {
  if (!Array.isArray(body.content)) return body;
  let left = 0;
  const content = body.content.map((block: unknown) => {
    if (!isObj(block) || block.type !== 'tool_use') return block;
    const notice =
      typeof block.id === 'string' ? withheld.get(block.id) : undefined;
    if (notice === undefined) {
      left += 1;
      return block;
    }
    return { type: 'text', text: notice };
  });
  return {
    ...body,
    content,
    ...(left === 0 && body.stop_reason === 'tool_use'
      ? { stop_reason: 'end_turn' }
      : {}),
  };
}

// ─── OpenAI Responses ───────────────────────────────────────────────────────

const TOOL_ITEMS = new Set<unknown>(['function_call', 'custom_tool_call']);

/** Events that carry a terminal `response` with the full `output`. */
const TERMINAL = new Set<unknown>([
  // Snapshots: empty on the first-party API, rewritten when they are not.
  'response.created',
  'response.in_progress',
  'response.completed',
  'response.incomplete',
  'response.failed',
]);

/** Events that carry a tool call's arguments as it streams. */
const TOOL_INPUT_EVENTS = new Set<unknown>([
  'response.function_call_arguments.delta',
  'response.function_call_arguments.done',
  'response.custom_tool_call_input.delta',
  'response.custom_tool_call_input.done',
]);

function noticeMessage(id: string, notice: string): Json {
  return {
    id,
    type: 'message',
    status: 'completed',
    role: 'assistant',
    content: [{ type: 'output_text', annotations: [], text: notice }],
  };
}

/** The notice for an output item, when it is a withheld tool call. */
function itemNotice(
  item: unknown,
  withheld: WithheldCalls,
): string | undefined {
  if (!isObj(item) || !TOOL_ITEMS.has(item.type)) return undefined;
  return typeof item.call_id === 'string'
    ? withheld.get(item.call_id)
    : undefined;
}

/** A terminal response's `output` with withheld calls replaced. */
function responsesOutput(
  output: unknown,
  withheld: WithheldCalls,
  messageIds: Map<string, string>,
): unknown {
  if (!Array.isArray(output)) return output;
  return output.map((item: unknown) => {
    const notice = itemNotice(item, withheld);
    if (notice === undefined || !isObj(item)) return item;
    const callId = item.call_id as string;
    const id = messageIds.get(callId) ?? freshId('msg');
    messageIds.set(callId, id);
    return noticeMessage(id, notice);
  });
}

interface Out {
  /** Kept as received, unless sequence numbers are renumbered. */
  frame?: SseFrame;
  /** Built here. */
  event?: Json;
}

function responsesStream(frames: SseFrame[], withheld: WithheldCalls): string {
  /** Item id of a withheld call to the id of the message replacing it. */
  const replaced = new Map<string, string>();
  /** Output indices of withheld calls, for events that carry no item id. */
  const replacedAt = new Set<string>();
  /** Call id to the message id, shared with the terminal `output`. */
  const messageIds = new Map<string, string>();
  const out: Out[] = [];
  for (const frame of frames) {
    const event = frameJson(frame);
    const type = event?.type;
    if (event && type === 'response.output_item.added') {
      const notice = itemNotice(event.item, withheld);
      if (notice !== undefined && isObj(event.item)) {
        const callId = event.item.call_id as string;
        const id = messageIds.get(callId) ?? freshId('msg');
        messageIds.set(callId, id);
        if (typeof event.item.id === 'string') replaced.set(event.item.id, id);
        replacedAt.add(String(event.output_index));
        const at = { item_id: id, output_index: event.output_index };
        const part = { type: 'output_text', annotations: [], text: notice };
        out.push(
          {
            event: {
              type: 'response.output_item.added',
              output_index: event.output_index,
              item: {
                ...noticeMessage(id, notice),
                status: 'in_progress',
                content: [],
              },
            },
          },
          {
            event: {
              type: 'response.content_part.added',
              ...at,
              content_index: 0,
              part: { ...part, text: '' },
            },
          },
          {
            event: {
              type: 'response.output_text.delta',
              ...at,
              content_index: 0,
              delta: notice,
            },
          },
          {
            event: {
              type: 'response.output_text.done',
              ...at,
              content_index: 0,
              text: notice,
            },
          },
          {
            event: {
              type: 'response.content_part.done',
              ...at,
              content_index: 0,
              part,
            },
          },
        );
        continue;
      }
    }
    if (event && TOOL_INPUT_EVENTS.has(type)) {
      // Matched by item id, or by output index when the event has no id.
      if (
        (typeof event.item_id === 'string' && replaced.has(event.item_id)) ||
        replacedAt.has(String(event.output_index))
      ) {
        continue;
      }
    }
    if (event && type === 'response.output_item.done') {
      const notice = itemNotice(event.item, withheld);
      if (notice !== undefined && isObj(event.item)) {
        const callId = event.item.call_id as string;
        const id = messageIds.get(callId) ?? freshId('msg');
        messageIds.set(callId, id);
        out.push({
          event: {
            type: 'response.output_item.done',
            output_index: event.output_index,
            item: noticeMessage(id, notice),
          },
        });
        continue;
      }
    }
    if (event && TERMINAL.has(type) && isObj(event.response)) {
      out.push({
        event: {
          ...event,
          response: {
            ...event.response,
            output: responsesOutput(
              event.response.output,
              withheld,
              messageIds,
            ),
          },
        },
      });
      continue;
    }
    out.push({ frame });
  }
  return renumber(out);
}

/**
 * Serialize, renumbering `sequence_number` from the first one seen when the
 * stream carries them.
 */
function renumber(out: Out[]): string {
  let next: number | undefined;
  for (const o of out) {
    const json = o.event ?? (o.frame ? frameJson(o.frame) : undefined);
    if (json && typeof json.sequence_number === 'number') {
      next = json.sequence_number;
      break;
    }
  }
  return out
    .map((o) => {
      if (o.frame) {
        const json = frameJson(o.frame);
        if (next === undefined || !json || !('sequence_number' in json)) {
          return o.frame.raw;
        }
        return sseFrame(o.frame.event, { ...json, sequence_number: next++ });
      }
      const event = o.event as Json;
      const numbered =
        next === undefined ? event : { ...event, sequence_number: next++ };
      return sseFrame(String(event.type), numbered);
    })
    .join('');
}

function responsesJson(body: Json, withheld: WithheldCalls): Json {
  return {
    ...body,
    output: responsesOutput(body.output, withheld, new Map()),
  };
}

// ─── Entry points ───────────────────────────────────────────────────────────

/**
 * A streamed response's frames as text, with the named tool calls replaced by
 * their notices. With nothing to withhold, the frames are returned as they
 * arrived.
 */
export function withholdToolCallsInStream(
  kind: ToolCallWire,
  frames: SseFrame[],
  withheld: WithheldCalls,
): string {
  if (withheld.size === 0) return frames.map((f) => f.raw).join('');
  return kind === 'anthropic-messages'
    ? anthropicStream(frames, withheld)
    : responsesStream(frames, withheld);
}

/**
 * A whole JSON response, with the named tool calls replaced by their notices.
 * Returns the body unchanged when it is not a JSON object.
 */
export function withholdToolCallsInJson(
  kind: ToolCallWire,
  body: string,
  withheld: WithheldCalls,
): string {
  if (withheld.size === 0) return body;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  if (!isObj(parsed)) return body;
  return JSON.stringify(
    kind === 'anthropic-messages'
      ? anthropicJson(parsed, withheld)
      : responsesJson(parsed, withheld),
  );
}
