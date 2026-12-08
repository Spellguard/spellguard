/**
 * MCP server summary (#2219): turn one host config entry (`mcpServers.<name>`
 * in Claude Code, `[mcp_servers.<name>]` in Codex) into the NAMES-ONLY record
 * plugin-sync reports. This is the privacy boundary: a server's `env`,
 * `headers`, arguments and full URL never leave this function. What leaves is:
 *
 *  - the launcher's base name (`npx`, `uvx`, `docker`), never its path;
 *  - for a package launcher, the package or image it runs
 *    (`@modelcontextprotocol/server-github`, `ghcr.io/github/github-mcp-server`),
 *    validated as a package or image name and refused when it looks like a key;
 *  - for a remote server, the URL host only;
 *  - whether MCP Guard fronts it.
 *
 * KEEP IDENTICAL in the Claude Code and Codex plugins
 * (`scripts/verify-codex-claude-parity.sh` diffs the two copies).
 */
export type McpServerScope = 'user' | 'project' | 'local' | 'managed';
export interface McpServerSummary {
    name: string;
    scope: McpServerScope;
    transport: 'stdio' | 'http' | 'sse';
    command?: string;
    package?: string;
    host?: string;
    guarded: boolean;
}
/** The server caps a report at 100 entries; never send more. */
export declare const MAX_REPORTED_MCP_SERVERS = 100;
/**
 * Summarize one configured MCP server. Returns null for an entry that is not
 * a server this host can start (no command and no URL, or an unusable name).
 */
export declare function summarizeMcpServer(name: string, scope: McpServerScope, entry: unknown): McpServerSummary | null;
/** Bounded, de-duplicated (first `scope`+`name` wins) report order. */
export declare function boundMcpServers(servers: readonly McpServerSummary[]): McpServerSummary[];
