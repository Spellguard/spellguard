// SPDX-License-Identifier: Apache-2.0

/**
 * Hook payloads from every host, read as Claude Code's.
 *
 * Claude Code, Grok Build's Agents Window and a Copilot hook registered under
 * a PascalCase event send snake_case fields (`tool_name`, `tool_input`). Grok
 * Build's terminal UI and Copilot's camelCase events send `toolName` with
 * `toolInput` (Grok) or `toolArgs` (Copilot, an object or a JSON string), and
 * `sessionId`. This maps the camelCase form onto the snake_case one, so the
 * adapter and the hooks read one shape. A payload that already carries
 * `tool_name` passes through unchanged.
 */

import type { ClaudeCodeHookPayload } from './hook-payload-adapter';

export type HostHookPayload = ClaudeCodeHookPayload & {
  hook_event_name?: string;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Copilot sends `toolArgs` as an object or as the JSON text of one. A string
 * that is not a JSON object carries no field this plugin can trust, so it reads
 * as no input at all: the push gate then treats the call as carrying no
 * command, which a host's own shell tool never is.
 */
function toolInputOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'string') {
    try {
      return record(JSON.parse(value));
    } catch {
      return undefined;
    }
  }
  return record(value);
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function normalizeHostPayload(raw: unknown): HostHookPayload {
  const payload = record(raw) ?? {};
  if (typeof payload.tool_name === 'string') {
    return payload as HostHookPayload;
  }
  const out: HostHookPayload = {};
  const sessionId = stringOf(payload.session_id) ?? stringOf(payload.sessionId);
  if (sessionId !== undefined) out.session_id = sessionId;
  const cwd = stringOf(payload.cwd) ?? stringOf(payload.workspaceRoot);
  if (cwd !== undefined) out.cwd = cwd;
  const toolName = stringOf(payload.toolName);
  if (toolName !== undefined) out.tool_name = toolName;
  const toolInput =
    toolInputOf(payload.tool_input) ??
    toolInputOf(payload.toolInput) ??
    toolInputOf(payload.toolArgs);
  if (toolInput !== undefined) out.tool_input = toolInput;
  const toolUseId =
    stringOf(payload.tool_use_id) ??
    stringOf(payload.toolUseId) ??
    stringOf(payload.toolCallId);
  if (toolUseId !== undefined) out.tool_use_id = toolUseId;
  const response = payload.tool_response ?? payload.toolResult;
  if (response !== undefined) out.tool_response = response;
  if (typeof payload.duration_ms === 'number') {
    out.duration_ms = payload.duration_ms;
  }
  const event =
    stringOf(payload.hook_event_name) ?? stringOf(payload.hookEventName);
  if (event !== undefined) out.hook_event_name = event;
  return out;
}
