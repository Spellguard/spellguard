// SPDX-License-Identifier: Apache-2.0

// Local SQLite store for agent edit records. Lives in the user's home
// directory under .spellguard/edits.db. Records are pruned after 24h.
//
// Note: the public methods (`record`, `queryByDir`, `queryByDirAllAgents`,
// `pruneOlderThan`) are declared `async` for forward compatibility with
// callers that already `await` them. The underlying SQLite prepared
// statements are strictly synchronous (both `node:sqlite`'s DatabaseSync and
// better-sqlite3), so there is no hidden I/O — the `Promise` wrapper is purely
// an API-shape choice, not an indicator of off-thread work.
//
// SQLite access goes through a portable 3-tier backend (see sqlite-backend.ts):
//   1. Node's built-in `node:sqlite` (flag-free on Node 24) — zero install,
//      no native binary.
//   2. An already-present `better-sqlite3` (local clone or vendored copy).
//   3. A `better-sqlite3` self-installed at `/spellguard-setup` time.
// If none is available the store degrades to a no-op (e.g. plugin mounted into
// a container with neither node:sqlite nor a vendored better-sqlite3) and emits
// a single stderr note. edit-store must NEVER throw — every hook invocation
// depends on it loading cleanly.

import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type SqliteBackend, loadSqliteBackend } from './sqlite-backend';

// Resolve the SQLite backend once at module load. `loadSqliteBackend` never
// throws — it returns null when no backend is usable.
const backend: SqliteBackend | null = loadSqliteBackend();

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
  // lineStart/lineEnd were previously stored as 1..N where N = lineCount of
  // contentAfter — meaningful only for full-file Write ops, misleading for
  // Edit substitutions (which don't actually start at line 1). Nothing
  // downstream consumed them (the diff-overlap algorithm walks
  // contentAfter text directly), so dropping the dead columns rather
  // than perpetuating the misleading metadata.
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
export type EditSpan = Pick<
  EditRecord,
  | 'filePath'
  | 'agentId'
  | 'timestamp'
  | 'origin'
  | 'windowStart'
  | 'windowEnd'
  | 'claimStart'
  | 'id'
  | 'baselineSeenId'
>;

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

let warnedDegraded = false;
function noopStore() {
  if (!warnedDegraded) {
    warnedDegraded = true;
    // Emit to stderr so the customer sees a single clear signal that commit-
    // observation correlation is unavailable. Hooks return {} on stdout to
    // the agent harness; degradation must not block tool execution. The fix is
    // either a newer Node (≥24, for flag-free node:sqlite) or running
    // /spellguard-setup, which self-installs better-sqlite3.
    process.stderr.write(
      '[spellguard-plugin] edit-store unavailable (no SQLite backend: node:sqlite not flag-free on this Node and better-sqlite3 not installed). Edit history will not be recorded; commit-observation correlation is degraded. Run /spellguard-setup or upgrade to Node 24+ to enable it.\n',
    );
  }
  return {
    async record(_r: EditRecord): Promise<void> {
      /* no-op */
    },
    async queryByDir(_input: AgentEditQuery): Promise<EditRecord[]> {
      return [];
    },
    async queryByDirAllAgents(
      _input: AllAgentsEditQuery,
    ): Promise<EditRecord[]> {
      return [];
    },
    async querySpansAllAgents(_input: AllAgentsEditQuery): Promise<EditSpan[]> {
      return [];
    },
    async queryFileHistory(_input: FileEditQuery): Promise<EditRecord[]> {
      return [];
    },
    async pruneOlderThan(_input: { olderThanIso: string }): Promise<void> {
      /* no-op */
    },
    close() {
      /* no-op */
    },
  };
}

/** Columns added after the table's first release, with their types. */
const ADDED_COLUMNS: ReadonlyArray<[string, string]> = [
  ['origin', 'TEXT'],
  ['fragment', 'INTEGER'],
  ['window_start', 'TEXT'],
  ['window_end', 'TEXT'],
  ['claim_start', 'TEXT'],
  ['baseline_seen_id', 'INTEGER'],
];

/**
 * Add the columns a store created by an older plugin lacks. Two hooks can
 * open the same file at once, so an add that loses the race ("duplicate
 * column") is not an error.
 */
function ensureAddedColumns(db: {
  exec(sql: string): void;
  prepare(sql: string): { all(params?: Record<string, unknown>): unknown[] };
}): void {
  const present = new Set(
    (
      db.prepare("SELECT name FROM pragma_table_info('edits')").all() as Array<{
        name: string;
      }>
    ).map((column) => column.name),
  );
  for (const [name, type] of ADDED_COLUMNS) {
    if (present.has(name)) continue;
    try {
      db.exec(`ALTER TABLE edits ADD COLUMN ${name} ${type}`);
    } catch (err) {
      if (!/duplicate column/i.test(String((err as Error)?.message))) throw err;
    }
  }
}

const SELECT_COLUMNS = `
  id, working_dir AS workingDir, file_path AS filePath,
  content_before AS contentBefore, content_after AS contentAfter,
  session_id AS sessionId, agent_id AS agentId, timestamp, origin,
  fragment, window_start AS windowStart, window_end AS windowEnd,
  claim_start AS claimStart, baseline_seen_id AS baselineSeenId`;

/** SQLite has no boolean: `fragment` reads back as 0, 1 or null. */
function fromRow<T extends { fragment?: unknown }>(row: T): T {
  return { ...row, fragment: row.fragment === 1 || row.fragment === true };
}

export function openEditStore(opts: { rootDir: string }) {
  if (!backend) return noopStore();
  mkdirSync(opts.rootDir, { recursive: true });
  // Lock the rootDir to owner-only (0o700) so no other local user
  // can list the SQLite files. The DB itself contains raw file content
  // from every Edit/Write tool call, which routinely includes secrets
  // accidentally pasted into source. mkdirSync respects the process
  // umask so we chmod explicitly. tryChmod swallows EPERM/ENOENT for
  // platforms that don't honour POSIX modes (Windows) — the WAL+shm
  // siblings are chmod'd best-effort below for the same reason.
  tryChmod(opts.rootDir, 0o700);
  const dbPath = join(opts.rootDir, 'edits.db');
  // Open through the adapter so the same code drives either node:sqlite's
  // DatabaseSync or better-sqlite3. The adapter normalizes `.pragma()` and
  // named-parameter binding so both backends behave identically.
  const db = backend.open(dbPath);
  // busy_timeout FIRST: switching to WAL takes a lock, and without the
  // timeout a hook opening the store while another holds it failed at once
  // with "database is locked". WAL then lets concurrent agent sessions
  // read/write the shared edits.db without blocking each other, and NORMAL
  // sync is its recommended pairing (durable up to an OS crash).
  db.pragma('busy_timeout = 5000');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  // Schema no longer carries line_start/line_end — see EditRecord
  // comment for rationale. Older DB files created before this migration
  // still have those columns but the new INSERT/SELECT just ignore them
  // (the auto-prune on open will eventually evict the stale rows; in the
  // meantime they're harmless leftover columns not referenced by any
  // downstream consumer).
  db.exec(`
    CREATE TABLE IF NOT EXISTS edits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      working_dir TEXT NOT NULL,
      file_path TEXT NOT NULL,
      content_before TEXT NOT NULL,
      content_after TEXT NOT NULL,
      session_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      origin TEXT,
      fragment INTEGER,
      window_start TEXT,
      window_end TEXT,
      claim_start TEXT,
      baseline_seen_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS edits_dir_ts ON edits (working_dir, timestamp);
  `);
  ensureAddedColumns(db);

  const insert = db.prepare(`
    INSERT INTO edits (working_dir, file_path, content_before, content_after,
                       session_id, agent_id, timestamp, origin, fragment,
                       window_start, window_end, claim_start, baseline_seen_id)
    VALUES (@workingDir, @filePath, @contentBefore, @contentAfter, @sessionId,
            @agentId, @timestamp, @origin, @fragment, @windowStart, @windowEnd,
            @claimStart, @baselineSeenId)
  `);
  // Claude Code and Codex share this file, so every read that credits lines to
  // an agent filters by that agent (#2075). The other reads span agents and
  // never credit anyone: baselines, and the contest check, which only removes
  // credit.
  const queryStmt = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM edits
    WHERE working_dir = @workingDir AND agent_id = @agentId
      AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp ASC
  `);
  const queryAllAgentsStmt = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM edits
    WHERE working_dir = @workingDir AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp ASC
  `);
  const queryFileStmt = db.prepare(`
    SELECT ${SELECT_COLUMNS}
    FROM edits
    WHERE working_dir = @workingDir AND file_path = @filePath
      AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp DESC, id DESC
  `);
  const querySpansStmt = db.prepare(`
    SELECT id, file_path AS filePath, agent_id AS agentId, timestamp, origin,
           window_start AS windowStart, window_end AS windowEnd,
           claim_start AS claimStart, baseline_seen_id AS baselineSeenId
    FROM edits
    WHERE working_dir = @workingDir AND (@since IS NULL OR timestamp >= @since)
    ORDER BY timestamp ASC
  `);
  const pruneStmt = db.prepare('DELETE FROM edits WHERE timestamp < @cutoff');

  // Chmod the DB + journal sibling files to 0o600. WAL mode
  // creates `<db>-wal` and `<db>-shm` lazily; touch them via the prune
  // statement above (which forces a journal write) and chmod them all
  // best-effort. New rows from `record()` would re-create them with
  // default umask, so we re-chmod after the prune statement to catch
  // the freshly-created journal files.
  pruneStmt.run({
    cutoff: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  });
  for (const suffix of ['', '-wal', '-shm']) {
    const path = `${dbPath}${suffix}`;
    if (existsSync(path)) tryChmod(path, 0o600);
  }

  return {
    async record(r: EditRecord): Promise<void> {
      insert.run({
        ...r,
        origin: r.origin ?? null,
        fragment: r.fragment ? 1 : 0,
        windowStart: r.windowStart ?? null,
        windowEnd: r.windowEnd ?? null,
        claimStart: r.claimStart ?? null,
        baselineSeenId: r.baselineSeenId ?? null,
      });
    },
    async queryByDir(input: AgentEditQuery): Promise<EditRecord[]> {
      return (
        queryStmt.all({
          workingDir: input.workingDir,
          agentId: input.agentId,
          since: input.sinceIso ?? null,
        }) as EditRecord[]
      ).map(fromRow);
    },
    async queryByDirAllAgents(
      input: AllAgentsEditQuery,
    ): Promise<EditRecord[]> {
      return (
        queryAllAgentsStmt.all({
          workingDir: input.workingDir,
          since: input.sinceIso ?? null,
        }) as EditRecord[]
      ).map(fromRow);
    },
    async querySpansAllAgents(input: AllAgentsEditQuery): Promise<EditSpan[]> {
      return querySpansStmt.all({
        workingDir: input.workingDir,
        since: input.sinceIso ?? null,
      }) as EditSpan[];
    },
    async queryFileHistory(input: FileEditQuery): Promise<EditRecord[]> {
      return (
        queryFileStmt.all({
          workingDir: input.workingDir,
          filePath: input.filePath,
          since: input.sinceIso ?? null,
        }) as EditRecord[]
      ).map(fromRow);
    },
    async pruneOlderThan(input: { olderThanIso: string }): Promise<void> {
      pruneStmt.run({ cutoff: input.olderThanIso });
    },
    close() {
      db.close();
    },
  };
}

// chmod helper, best-effort. Windows / non-POSIX filesystems may
// not honour the mode and throw EPERM/ENOTSUP; treat those as soft
// failures because the worst case is the file keeps the umask default
// and the warning would be noise on platforms where modes don't matter.
function tryChmod(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch {
    // Ignored — see comment above.
  }
}
