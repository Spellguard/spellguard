import { type McpServerSummary } from '@spellguard/coding-agent-core/lib/mcp-server-summary';
export interface CollectMcpServersOptions {
    /** The project directory (default: the hook's working directory). */
    cwd?: string;
    /** Override `~/.codex` / CODEX_HOME (tests). */
    codexHome?: string;
}
export declare function collectMcpServers(options?: CollectMcpServersOptions): McpServerSummary[] | undefined;
