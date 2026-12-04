// SPDX-License-Identifier: Apache-2.0

/**
 * Server-sent events framing that keeps every frame's bytes.
 *
 * Anthropic Messages and OpenAI Responses streams name each event twice: in
 * an `event:` line and in the JSON `type`. The Anthropic SDK dispatches on the
 * `event:` line (`message_start`, `ping`, `error`, ...), so a relay that kept
 * only the `data:` lines would break it. A frame read here can be sent on as
 * it arrived (`raw`), or rebuilt with `sseFrame` when its content must change.
 */

/** One SSE frame. */
export interface SseFrame {
  /** The frame as received, including the blank line that ended it. */
  raw: string;
  /** The `event:` field, when the frame has one. */
  event?: string;
  /** The `data:` lines joined with a newline, when the frame has any. */
  data?: string;
}

/** The end of a frame: a blank line, in any of the three line endings. */
const FRAME_END = /\r\n\r\n|\n\n|\r\r/;

/** Parse one frame's fields (comments and unknown fields are ignored). */
export function parseFrame(raw: string): SseFrame {
  const frame: SseFrame = { raw };
  const data: string[] = [];
  for (const line of raw.split(/\r\n|\r|\n/)) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') frame.event = value;
    else if (field === 'data') data.push(value);
  }
  if (data.length > 0) frame.data = data.join('\n');
  return frame;
}

/** A frame's data as a JSON object, or undefined when it is not one. */
export function frameJson(
  frame: SseFrame,
): Record<string, unknown> | undefined {
  if (frame.data === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(frame.data);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** One frame as text: an optional `event:` line and one `data:` line. */
export function sseFrame(event: string | undefined, data: unknown): string {
  const json = typeof data === 'string' ? data : JSON.stringify(data);
  return `${event ? `event: ${event}\n` : ''}data: ${json}\n\n`;
}

/**
 * Splits a byte stream into frames as they complete. Bytes after the last
 * blank line are held until more arrive, or returned by `end()`.
 */
export class SseFrameReader {
  private buffer = '';
  private readonly decoder = new TextDecoder();

  push(chunk: Uint8Array): SseFrame[] {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    return this.drain();
  }

  /** The frames left when the stream ends, including an unterminated one. */
  end(): SseFrame[] {
    this.buffer += this.decoder.decode();
    const frames = this.drain();
    if (this.buffer.length > 0) {
      frames.push(parseFrame(this.buffer));
      this.buffer = '';
    }
    return frames;
  }

  private drain(): SseFrame[] {
    const frames: SseFrame[] = [];
    let match = FRAME_END.exec(this.buffer);
    while (match) {
      const end = match.index + match[0].length;
      frames.push(parseFrame(this.buffer.slice(0, end)));
      this.buffer = this.buffer.slice(end);
      match = FRAME_END.exec(this.buffer);
    }
    return frames;
  }
}
