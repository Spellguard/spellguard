import type { McpServerSummary } from '@spellguard/coding-agent-core/lib/mcp-server-summary';
/**
 * Canonical framework slug for the WIRE/DB (`agents.framework`) — distinct from
 * the on-disk path slug in `framework-slug.ts` (`claude-code`, hyphen). Shared
 * by both the startup plugin-sync AND the bootstrap_request frame so the value
 * the server records at creation matches what plugin-sync reconciles to.
 */
export declare const FRAMEWORK = "claude_code";
/**
 * The plugin manifest, whose `version` is the release the host installed.
 * Never `package.json`: its version is a fixed `0.0.1` placeholder, so every
 * agent reported plugin 0.0.1 (found on #2219).
 */
export declare const PLUGIN_MANIFEST = ".claude-plugin/plugin.json";
export declare function readPluginVersion(): string;
export declare function syncFrameworkIdentity(options: {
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
}): Promise<void>;
