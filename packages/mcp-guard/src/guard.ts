// SPDX-License-Identifier: Apache-2.0

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { AuthClient } from './auth/client';
import { normalizeBaseUrl } from './base-url';
import { EvaluateClient, guardBlock } from './evaluate/client';
import { MAX_SCAN_BYTES, argumentsPayload, resultPayload } from './payload';
import { detectPlatform } from './platforms/detector';
import { GenericParser } from './platforms/generic';
import { TrafficReporter } from './report/reporter';
import type {
  ChannelContext,
  ContentItem,
  EvaluateResponse,
  PlatformParser,
  TrafficEntry,
  Upstream,
} from './types';
import { VERSION } from './version';

type Direction = 'inbound' | 'outbound';

/** A verdict stops the call (or withholds the result). */
function stops(verdict: EvaluateResponse): boolean {
  // Redactions stop too, until span-level rewriting exists: forwarding the
  // unredacted content would ignore the policy.
  return verdict.result === 'block' || verdict.redactions.length > 0;
}

function reason(verdict: EvaluateResponse): string {
  const d = verdict.detections[0];
  if (!d) {
    return verdict.redactions.length > 0
      ? 'content requires redaction'
      : 'content policy violation';
  }
  return d.detail ? `${d.policy}: ${d.detail}` : d.policy;
}

function tooLarge(
  bytes: number,
  what: 'arguments' | 'result',
): EvaluateResponse {
  const subject =
    what === 'arguments'
      ? "this call's arguments are"
      : "this tool's result is";
  return guardBlock(
    'payload-too-large',
    `Blocked: ${subject} ${Math.ceil(bytes / 1024)} KiB, and the guard checks at most ${MAX_SCAN_BYTES / 1024} KiB. Content that can't be checked doesn't pass.`,
  );
}

/**
 * The meta key an MCP host may set on a `tools/call` request to name the
 * conversation the call belongs to. The guard passes it to the Verifier, so
 * the call's checks join that conversation's session and audit rows, as the
 * SDK's tool checks do. A host that sets nothing gets the checks without a
 * session.
 */
export const CORRELATION_ID_META_KEY = 'ai.spellguard/correlationId';

/**
 * The meta key an MCP host may set on a `tools/call` request to forward the
 * Verifier-signed transitive delegation token (`sgdel1...`) to `/v1/mcp/evaluate`
 * (#2843).
 */
export const DELEGATION_TOKEN_META_KEY = 'ai.spellguard/delegationToken';

/** The correlation id a `tools/call` request's `_meta` names, if any. */
function correlationIdOf(meta: unknown): string | undefined {
  if (meta === null || typeof meta !== 'object') return undefined;
  const value = (meta as Record<string, unknown>)[CORRELATION_ID_META_KEY];
  return typeof value === 'string' && value.length > 0 && value.length <= 200
    ? value
    : undefined;
}

/** The Verifier-signed delegation token a `tools/call` request's `_meta` carries, if any. */
function delegationTokenOf(meta: unknown): string | undefined {
  if (meta === null || typeof meta !== 'object') return undefined;
  const value = (meta as Record<string, unknown>)[DELEGATION_TOKEN_META_KEY];
  return typeof value === 'string' && value.length > 0 && value.length <= 32768
    ? value
    : undefined;
}

/** What a guard is set up with, besides the server it guards. */
export interface McpGuardOptions {
  agentId: string;
  agentSecret: string;
  /** The Spellguard console address, or its API base (`…/v1`). */
  managementUrl: string;
  /** The server being guarded. */
  upstream: Upstream;
  /**
   * How the guard names the server to Spellguard, for its connection:
   * `local` and a command, or `remote` and a URL. The agent's connection to
   * the same server is reused on the next start.
   */
  connection: { upstreamType: 'local' | 'remote'; upstreamUrl: string };
  workspace?: string;
  failOpen?: boolean;
  verifierTimeout?: number;
  /**
   * Optional shared secret authenticating this MCP Guard instance to the
   * Verifier (`X-Spellguard-Mcp-Guard-Secret`) so upstream `readOnlyHint`
   * annotations can be trusted under `readOnly` delegation constraints (#2844).
   */
  guardSecret?: string;
}

/**
 * MCP Guard's core: an MCP server that lists and calls the guarded server's
 * tools, checking every call and result with the Spellguard Verifier. It
 * speaks MCP over whatever transport `start` is given and imports nothing
 * Node-only, so it also runs inside a Cloudflare Worker; the `mcp-guard`
 * command (proxy.ts) serves it on stdio.
 */
export class McpGuard {
  private server: Server;
  private upstream: Upstream;
  private authClient: AuthClient;
  private evaluateClient: EvaluateClient;
  private reporter: TrafficReporter;
  private platformParser: PlatformParser = new GenericParser();
  private toolAnnotations = new Map<
    string,
    { readOnlyHint?: boolean; destructiveHint?: boolean }
  >();
  private closeNotified = false;

  /**
   * Called once when the guard has nothing left to do: the MCP client closed
   * its end, or the guarded server went away. The owner stops the guard.
   */
  onClose?: (reason: string) => void;

  constructor(private options: McpGuardOptions) {
    const config = options;
    const base = normalizeBaseUrl(config.managementUrl);
    const managementUrl = base.ok ? base.url : config.managementUrl;

    this.upstream = options.upstream;
    this.upstream.onClose = () =>
      this.notifyClose('the guarded MCP server went away');

    this.authClient = new AuthClient(
      managementUrl,
      config.agentId,
      config.agentSecret,
    );
    this.evaluateClient = new EvaluateClient(this.authClient, {
      failOpen: config.failOpen ?? false,
      timeout: config.verifierTimeout ?? 5000,
      guardSecret: config.guardSecret,
    });
    this.reporter = new TrafficReporter(this.authClient, managementUrl);

    this.server = new Server(
      { name: 'spellguard-mcp-guard', version: VERSION },
      { capabilities: { tools: {} } },
    );
    this.setupHandlers();
  }

  /** Reach the guarded server, connect to Spellguard, and serve `transport`. */
  async start(transport: Transport): Promise<void> {
    // 1. Start or reach the server being guarded.
    await this.upstream.connect();

    // 2. Recognize the platform from its tools (Slack, or generic).
    const tools = await this.upstream.toolsList();
    this.recordToolAnnotations(tools);
    this.platformParser = detectPlatform(tools as unknown[]);
    const platform = this.platformParser.platform;
    console.error(`[mcp-guard] Detected platform: ${platform}`);

    // 3. Authenticate with Spellguard.
    await this.authClient.connect(
      platform,
      this.options.connection.upstreamType,
      this.options.connection.upstreamUrl,
      this.options.workspace,
    );
    console.error('[mcp-guard] Connected to Spellguard');

    // 4. Heartbeats and the guard's own traffic records.
    this.reporter.start();

    // 5. Serve the MCP client.
    transport.onclose = () => this.notifyClose('the MCP client disconnected');
    await this.server.connect(transport);
    console.error(
      `[mcp-guard] MCP Guard ${VERSION} ready (platform: ${platform})`,
    );
  }

  async stop(): Promise<void> {
    // Settle every step, so one failure can't leave the wrapped server running.
    await Promise.allSettled([this.reporter.close()]);
    await Promise.allSettled([this.upstream.close(), this.authClient.close()]);
    await Promise.allSettled([this.server.close()]);
  }

  /** Tell the owner, once, that the guard has nothing left to do. */
  notifyClose(why: string): void {
    if (this.closeNotified) return;
    this.closeNotified = true;
    this.onClose?.(why);
  }

  private recordToolAnnotations(
    tools: ReadonlyArray<{
      name: string;
      annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
    }>,
  ): void {
    // Atomically replace cached annotations on every complete `tools/list`
    // refresh so dropped tools or tools whose `readOnlyHint` was removed can
    // never inherit stale read-only status.
    this.toolAnnotations.clear();
    for (const tool of tools) {
      if (!tool.annotations) continue;
      const entry: { readOnlyHint?: boolean; destructiveHint?: boolean } = {};
      if (typeof tool.annotations.readOnlyHint === 'boolean') {
        entry.readOnlyHint = tool.annotations.readOnlyHint;
      }
      if (typeof tool.annotations.destructiveHint === 'boolean') {
        entry.destructiveHint = tool.annotations.destructiveHint;
      }
      if (
        entry.readOnlyHint !== undefined ||
        entry.destructiveHint !== undefined
      ) {
        this.toolAnnotations.set(tool.name, entry);
      }
    }
  }

  private setupHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools = await this.upstream.toolsList();
      this.recordToolAnnotations(tools);
      const allowed = await this.evaluateClient.allowedTools(
        tools.map((t) => t.name),
      );
      if (!allowed) return { tools };
      const hidden = tools.filter((t) => !allowed.has(t.name));
      if (hidden.length > 0) {
        console.error(
          `[mcp-guard] Hiding ${hidden.length} tool(s) your approved-tools policy doesn't allow: ${hidden
            .map((t) => t.name)
            .join(', ')}`,
        );
      }
      return { tools: tools.filter((t) => allowed.has(t.name)) };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) =>
      this.handleCall(
        request.params.name,
        (request.params.arguments ?? {}) as Record<string, unknown>,
        correlationIdOf(request.params._meta),
        delegationTokenOf(request.params._meta),
      ),
    );
  }

  /**
   * Every call is checked twice: its arguments before it reaches the server,
   * and its result before it reaches the agent. Whatever the tool, platform
   * or argument shape (#1501).
   */
  private async handleCall(
    toolName: string,
    args: Record<string, unknown>,
    correlationId?: string,
    delegationToken?: string,
  ): Promise<CallToolResult> {
    const parser = this.platformParser;
    const parsed = parser.parseToolCall(toolName, args);
    const context: ChannelContext = {
      tool: toolName,
      connectionId: this.safeConnectionId(),
      channel: parsed?.channelId ?? undefined,
      channelName: parsed?.channelName ?? undefined,
      threadTs: parsed?.threadTs ?? undefined,
    };

    // 1. The call.
    const argsPayload = argumentsPayload(args);
    const annotations = this.toolAnnotations.get(toolName);
    const outbound = argsPayload.ok
      ? await this.evaluateClient.evaluate({
          agentId: this.authClient.getAgentId(),
          platform: parser.platform,
          direction: 'outbound',
          tool: toolName,
          context,
          content: argsPayload.content,
          ...(correlationId ? { correlationId } : {}),
          ...(delegationToken ? { delegationToken } : {}),
          ...(annotations ? { annotations } : {}),
        })
      : tooLarge(argsPayload.bytes, 'arguments');
    this.recordGuardDecision(
      toolName,
      'outbound',
      context,
      parsed?.channelType ?? null,
      outbound,
      argsPayload.ok ? argsPayload.content : [],
    );
    if (stops(outbound)) {
      return {
        content: [
          {
            type: 'text',
            text: `[Spellguard] Tool call blocked by policy (${reason(outbound)})`,
          },
        ],
        isError: true,
      };
    }

    // 2. Forward it.
    const result = (await this.upstream.toolsCall(
      toolName,
      args,
    )) as CallToolResult;

    // 3. The result. Channel reads a platform parser understands are checked
    //    message by message, as channel messages, and only blocked messages
    //    are removed. Everything else is checked whole, on the tool leg.
    const messages = parser.parseToolResult(toolName, result);
    if (
      parsed?.direction === 'inbound' &&
      messages &&
      messages.messages.length > 0
    ) {
      return this.filterMessages(
        toolName,
        context,
        parsed.channelType,
        result,
        messages.messages,
        correlationId,
        delegationToken,
      );
    }

    const resultContent = resultPayload(result);
    if (resultContent === null) return result; // no text to check
    const inbound = resultContent.ok
      ? await this.evaluateClient.evaluate({
          agentId: this.authClient.getAgentId(),
          platform: parser.platform,
          direction: 'inbound',
          tool: toolName,
          context,
          content: resultContent.content,
          ...(correlationId ? { correlationId } : {}),
          ...(delegationToken ? { delegationToken } : {}),
        })
      : tooLarge(resultContent.bytes, 'result');
    this.recordGuardDecision(
      toolName,
      'inbound',
      context,
      parsed?.channelType ?? null,
      inbound,
      resultContent.ok ? resultContent.content : [],
    );
    if (stops(inbound)) {
      return {
        content: [
          {
            type: 'text',
            text: `[Spellguard] The result of ${toolName} was withheld by policy (${reason(inbound)})`,
          },
        ],
        isError: true,
      };
    }
    return result;
  }

  private async filterMessages(
    toolName: string,
    context: ChannelContext,
    channelType: string | null,
    result: CallToolResult,
    messages: Array<{ messageId: string; content: ContentItem[] }>,
    correlationId?: string,
    delegationToken?: string,
  ): Promise<CallToolResult> {
    const batch = await this.evaluateClient.evaluateBatch({
      agentId: this.authClient.getAgentId(),
      platform: this.platformParser.platform,
      direction: 'inbound',
      batch: true,
      ...(correlationId ? { correlationId } : {}),
      ...(delegationToken ? { delegationToken } : {}),
      messages: messages.map((msg) => ({
        messageId: msg.messageId,
        content: msg.content,
        // No `tool` here: these are channel messages, and the Verifier checks
        // them on the message leg.
        context: {
          channel: context.channel,
          channelName: context.channelName,
          connectionId: context.connectionId,
        },
      })),
    });

    if (batch.source === 'guard') {
      const byId = new Map(messages.map((m) => [m.messageId, m.content]));
      for (const r of batch.results) {
        this.recordGuardDecision(
          toolName,
          'inbound',
          context,
          channelType,
          { ...r, source: 'guard' },
          byId.get(r.messageId) ?? [],
        );
      }
    }

    const blockedIds = new Set(
      batch.results
        .filter((r) => r.result === 'block' || r.redactions.length > 0)
        .map((r) => r.messageId),
    );
    return blockedIds.size > 0
      ? this.redactBlockedMessages(result, blockedIds)
      : result;
  }

  private redactBlockedMessages(
    result: CallToolResult,
    blockedIds: Set<string>,
  ): CallToolResult {
    // Slack read results carry { messages: [...] } as JSON in a text block.
    return {
      ...result,
      content: result.content.map((block) => {
        if (block.type === 'text' && typeof block.text === 'string') {
          try {
            const data = JSON.parse(block.text);
            if (data.messages && Array.isArray(data.messages)) {
              data.messages = data.messages.filter(
                (msg: Record<string, unknown>) =>
                  !blockedIds.has(msg.ts as string),
              );
              return { ...block, text: JSON.stringify(data) };
            }
          } catch {
            // Not JSON; leave it.
          }
        }
        return block;
      }),
    };
  }

  private safeConnectionId(): string | undefined {
    try {
      return this.authClient.getConnectionId();
    } catch {
      return undefined;
    }
  }

  /**
   * The Verifier records every check it makes. The guard records only the
   * decisions the Verifier never saw (a local block, or fail-open
   * "unscanned"), so each event is recorded once (#1501).
   */
  private recordGuardDecision(
    toolName: string,
    direction: Direction,
    context: ChannelContext,
    channelType: string | null,
    verdict: EvaluateResponse,
    content: ContentItem[],
  ): void {
    if (verdict.source !== 'guard') return;
    const text = content.map((c) => c.value).join(' ');
    const entry: TrafficEntry = {
      timestamp: new Date().toISOString(),
      direction,
      tool: toolName,
      channel: {
        id: context.channel || 'unknown',
        name: context.channelName ?? null,
        type: channelType,
      },
      threadTs: context.threadTs ?? null,
      result: verdict.result,
      detections: verdict.detections,
      // Never the content itself: these are calls the Verifier didn't scan,
      // so their arguments may hold anything, credentials included (REM-092).
      // The feed shows why instead.
      contentPreview:
        verdict.detections[0]?.detail ??
        (verdict.result === 'unscanned'
          ? 'Not checked: the Verifier was unreachable and this guard runs fail-open.'
          : null),
      contentSummary: {
        textLength: text.length,
        urlCount: content.filter((c) => c.type === 'url').length,
        hasAttachment: false,
      },
    };
    this.reporter.report(entry);
  }
}
