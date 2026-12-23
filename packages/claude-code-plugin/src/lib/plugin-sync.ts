// SPDX-License-Identifier: Apache-2.0

/**
 * Plugin-sync client — fires a single POST /v1/agents/:id/plugin-sync
 * to the Spellguard backend on plugin startup. Graceful-degrade on any
 * failure (logs ERROR, does not throw, never retried).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createManagementClient } from '@spellguard/agent-control';
import type { McpServerSummary } from '@spellguard/coding-agent-core/lib/mcp-server-summary';
import { collectMcpServers } from './mcp-inventory';
import { syncFramework } from './sync-framework';

/**
 * Canonical framework slug for the WIRE/DB (`agents.framework`) — distinct from
 * the on-disk path slug in `framework-slug.ts` (`claude-code`, hyphen). Shared
 * by both the startup plugin-sync AND the bootstrap_request frame so the value
 * the server records at creation matches what plugin-sync reconciles to.
 */
export const FRAMEWORK = 'claude_code';
/**
 * The plugin manifest, whose `version` is the release the host installed.
 * Never `package.json`: its version is a fixed `0.0.1` placeholder, so every
 * agent reported plugin 0.0.1 (found on #2219).
 */
export const PLUGIN_MANIFEST = '.claude-plugin/plugin.json';
const TIMEOUT_MS = 5_000;

export function readPluginVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const manifest = JSON.parse(
      readFileSync(resolve(here, '..', '..', PLUGIN_MANIFEST), 'utf8'),
    );
    return typeof manifest.version === 'string' ? manifest.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function syncFrameworkIdentity(options: {
  agentId: string;
  managementUrl: string;
  agentSecret: string;
  fetchImpl?: typeof fetch;
  /**
   * The configured MCP servers to report (#2219). Default: read from this
   * host's config. `undefined` from the reader (a failed read) sends no list,
   * which leaves the server's last report in place.
   */
  mcpServers?: McpServerSummary[];
}): Promise<void> {
  const base = options.managementUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const api = createManagementClient({
      baseUrl: base,
      agentId: options.agentId,
      agentSecret: options.agentSecret,
      // The plugin-sync route is authed with Authorization: Bearer
      // (requireAgentBearer), not the X-Spellguard-Agent-* headers.
      auth: 'bearer',
      fetchImpl: (input, init) =>
        (options.fetchImpl ?? fetch)(input, {
          ...init,
          signal: controller.signal,
        }),
    });
    const { error, response } = await api.POST('/agents/{id}/plugin-sync', {
      params: { path: { id: options.agentId } },
      body: {
        framework: syncFramework(),
        pluginVersion: readPluginVersion(),
        mcpServers:
          'mcpServers' in options ? options.mcpServers : collectMcpServers(),
      },
    });

    if (error) {
      console.error(
        JSON.stringify({
          event: 'plugin_sync.failed',
          status: response.status,
          agentId: options.agentId,
        }),
      );
      return;
    }

    console.error(
      JSON.stringify({
        event: 'plugin_sync.ok',
        agentId: options.agentId,
      }),
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'plugin_sync.failed',
        error: (err as Error).message,
        agentId: options.agentId,
      }),
    );
  } finally {
    clearTimeout(timer);
  }
}
