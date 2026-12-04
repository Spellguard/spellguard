import type { openEditStore } from '../lib/edit-store';
type Store = ReturnType<typeof openEditStore>;
export interface SessionContext {
    sessionId: string;
    agentId: string;
    workingDir: string;
}
export interface ToolInput {
    file_path?: string;
    old_string?: string;
    new_string?: string;
    replace_all?: boolean;
    content?: string;
}
export interface RecordEditDeps {
    /** The file's content at HEAD, or null when HEAD has none. */
    readHeadContent?: (workingDir: string, relPath: string) => string | null;
    /** The file's mtime in ms, or null when it can't be read. */
    readMtimeMs?: (absPath: string) => number | null;
    /** The file's content, or null when it can't be read. */
    readFileText?: (absPath: string) => string | null;
    /** Current time in ms. */
    nowMs?: number;
}
export declare function recordEditFromToolUse(input: {
    store: Store;
    sessionContext: SessionContext;
    toolName: string;
    toolInput: ToolInput;
    /** PostToolUse's tool result; the file's previous content comes from it. */
    toolResponse?: unknown;
    deps?: RecordEditDeps;
}): Promise<void>;
export {};
