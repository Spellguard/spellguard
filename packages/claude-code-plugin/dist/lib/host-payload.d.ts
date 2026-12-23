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
export declare function normalizeHostPayload(raw: unknown): HostHookPayload;
