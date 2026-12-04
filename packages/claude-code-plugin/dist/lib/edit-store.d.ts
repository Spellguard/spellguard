/**
 * How a row's authorship is known. `reported`: a structured tool call (Edit,
 * Write) said what it changed. `inferred`: the Bash-edit capture took a change
 * it saw in a command's window to be the command's (#2082).
 */
export type EditOrigin = 'reported' | 'inferred';
export interface EditRecord {
    /** The store's row id, in commit order. Set by the store; ignored on record. */
    id?: number;
    workingDir: string;
    filePath: string;
    contentBefore: string;
    contentAfter: string;
    sessionId: string;
    agentId: string;
    timestamp: string;
    /** Null on rows written before the column existed; read as `reported`. */
    origin?: EditOrigin | null;
    /**
     * True when the contents are only the changed part of the file (an Edit's
     * strings) rather than the whole file. Such a row says nothing about the
     * rest of the file, so it is never a baseline for the file's content.
     */
    fragment?: boolean | null;
    /**
     * When the change could have landed on disk, as an ISO interval
     * [windowStart, windowEnd]: the file's mtime for a reported edit, the
     * command's window for an inferred one. Attribution compares these
     * intervals to decide which inferred claims another agent contests
     * (`edit-contest.ts`). Null on older rows.
     */
    windowStart?: string | null;
    windowEnd?: string | null;
    /**
     * For an inferred claim: the earliest mtime the capture accepted as the
     * command's, slack included (ISO). Changes that landed from here to
     * `windowEnd` may be in the claim. `windowStart` is the command's REAL
     * start, when its own change could first have landed.
     */
    claimStart?: string | null;
    /**
     * For an inferred row: the highest row id the capture's baseline read saw.
     * SQLite commits one writer at a time and ids grow in commit order, so
     * every row with an id at or below it was visible to that read, and no
     * row above it was. A clock cannot say this: a row's `timestamp` is taken
     * when its hook starts, before its insert.
     */
    baselineSeenId?: number | null;
}
/** When and by whom a file was edited, without its content (`edit-contest.ts`). */
export type EditSpan = Pick<EditRecord, 'filePath' | 'agentId' | 'timestamp' | 'origin' | 'windowStart' | 'windowEnd' | 'claimStart' | 'id' | 'baselineSeenId'>;
/**
 * The edits one agent made in a working directory. This is the only query that
 * may feed line attribution: Claude Code and Codex share `~/.spellguard/edits.db`,
 * and an unfiltered read credited one agent's lines to the other's commits
 * (#2075).
 */
export interface AgentEditQuery {
    workingDir: string;
    agentId: string;
    sinceIso?: string;
}
/**
 * Every agent's edits in a working directory. For baselines only (the latest
 * known content of a file before a command ran); never for crediting lines.
 */
export interface AllAgentsEditQuery {
    workingDir: string;
    sinceIso?: string;
}
/**
 * Every agent's rows for one file, newest first. For baselines only, like
 * `queryByDirAllAgents`; never for crediting lines.
 */
export interface FileEditQuery {
    workingDir: string;
    filePath: string;
    sinceIso?: string;
}
export declare function openEditStore(opts: {
    rootDir: string;
}): {
    record(_r: EditRecord): Promise<void>;
    queryByDir(_input: AgentEditQuery): Promise<EditRecord[]>;
    queryByDirAllAgents(_input: AllAgentsEditQuery): Promise<EditRecord[]>;
    querySpansAllAgents(_input: AllAgentsEditQuery): Promise<EditSpan[]>;
    queryFileHistory(_input: FileEditQuery): Promise<EditRecord[]>;
    pruneOlderThan(_input: {
        olderThanIso: string;
    }): Promise<void>;
    close(): void;
};
