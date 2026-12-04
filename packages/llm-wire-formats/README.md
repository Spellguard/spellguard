# @spellguard/llm-wire-formats

Model API wire formats for the code that inspects model traffic, such as the
Verifier's LLM gateway (`packages/verifier/src/proxy/llm-gateway.ts`). Pure
TypeScript; it does no I/O.

| Module | What it does |
|---|---|
| `src/extract.ts` | `classify` a call by its path; `parseRequest` into located content parts (`current`, `history`), each replaceable; `unreadRequestText` for everything else a request carries, with identifiers checked against strict shapes at exact paths; `ResponseAssembler` for a streamed or whole response, optionally reading every copy of a tool call; `decodeBody` and `encodeBody` for `Content-Encoding` |
| `src/sse.ts` | `SseFrameReader`: SSE frames with their bytes kept, so a relay can pass them on unchanged |
| `src/withhold.ts` | Replace chosen tool calls in an Anthropic Messages or OpenAI Responses response (stream or JSON) with a notice, keeping it well formed |

Formats: Anthropic Messages (and Anthropic-compatible endpoints), OpenAI
Responses (and Responses-compatible endpoints), OpenAI Chat Completions.
Tool-call withholding covers the first two.

Tests live in `tests/unit/llm-wire-formats/` (the parser, framing and
withholding) and `tests/unit/verifier/` (the gateway routes).
