import { type McpServerSummary } from '@spellguard/coding-agent-core/lib/mcp-server-summary';
export interface CollectMcpServersOptions {
    /** The project directory (default: the hook's working directory). */
    cwd?: string;
    /** Override the user config file (default: `~/.claude.json`). */
    userConfigPath?: string;
    /** Override the managed file (default: the platform's managed path). */
    managedConfigPath?: string | null;
}
export declare function collectMcpServers(options?: CollectMcpServersOptions): McpServerSummary[] | undefined;
