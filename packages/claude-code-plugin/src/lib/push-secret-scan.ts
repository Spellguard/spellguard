// SPDX-License-Identifier: Apache-2.0

/**
 * The push secret scan in the PreToolUse hook (#2277,
 * internal design notes, sections 3 and 4).
 *
 * For each repository a push goes to, the hook asks Management whether the
 * merge check rule `commits-require-secret-scan` is on (the switch). When it
 * is, it scans each outgoing commit's added lines, blocks a push whose
 * commits match, and reports each commit's result, for a blocked push and an
 * allowed one. Off means no git command, no scan and no report.
 *
 * What leaves the machine: SHAs, rule ids, paths, counts and the pattern set.
 * Never the matched text, the line, a line number or a hash of the match.
 *
 * Byte-identical in the Claude Code and Codex plugins
 * (tests/unit/plugin/shared-file-parity.test.ts).
 */

import { randomUUID } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { createManagementClient } from '@spellguard/agent-control';
import { parseGitRemote } from '@spellguard/coding-agent-core/lib/git-remote-canonicalizer';
import type { ReportingPlugin } from '@spellguard/coding-agent-core/lib/reporting-plugin';
import {
  type CommitScanResult,
  DEFAULT_SCAN_LIMITS,
  type NotScannedReason,
  SECRET_SCAN_PATTERN_SET,
  type ScanLimits,
  secretCategory,
} from '@spellguard/secret-scan';
import { type PushScan, scanPush } from '@spellguard/secret-scan/git';
import { defaultConfigDir } from './config-store';
import type { GithubCredentialState } from './github-grant-generation';

/** One `git push` in the command, where it runs and what it names. */
export interface GithubPushTarget {
  /** The directory git runs the push in; null when the command doesn't say. */
  cwd: string | null;
  /** The push's words after `push`. */
  args: string[];
  /** The URL of the remote it pushes to. */
  remoteUrl: string;
  /**
   * Set when the commits the push sends can't be listed before the command
   * runs: the command makes or changes commits before it pushes, or the
   * push's directory is unknown.
   */
  unscannable?: 'commits_change_first' | 'directory_unknown';
  /**
   * Per-target credential answer from the adapter (#2280): lets a multi-push
   * command report a credential stop only for the push whose own target
   * lacked a usable credential.
   */
  credentialState?: GithubCredentialState;
}

export interface PushSecretScanDeps {
  /** Management's origin, without `/v1`. */
  baseUrl: string;
  agentId: string;
  agentSecret: string;
  fetchImpl?: typeof fetch;
  /** Where the stored switch answers and the spool live. */
  configDir?: string;
  env?: NodeJS.ProcessEnv;
  limits?: Partial<ScanLimits>;
  now?: () => number;
}

/** How long the switch read may take. */
export const SWITCH_TIMEOUT_MS = 2_000;
/** How long one report may take before it goes to the spool. */
export const REPORT_TIMEOUT_MS = 1_500;
/** The most spooled reports one hook sends, and for how long. */
export const SPOOL_FLUSH_MAX = 50;
export const SPOOL_FLUSH_BUDGET_MS = 1_000;
/** A spooled report older than this is dropped. */
export const SPOOL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** The most stored switch answers kept. */
const SWITCH_STORE_MAX = 500;
/**
 * The most commits one report carries. The route takes 1000; smaller
 * reports, sent together, each finish within the report timeout.
 */
const REPORT_COMMITS_MAX = 100;
/** The longest path the route takes; a longer one is counted, not named. */
const REPORT_PATH_MAX = 4_096;
/** The most findings the block message lists. */
const MESSAGE_FINDINGS_MAX = 10;

export const SWITCH_FILE = 'secret-scan-switch.json';
export const SPOOL_DIR = 'secret-scan-outbox';

/** A repository a push goes to, as the switch and the report name it. */
interface PushRepository {
  host: string;
  /** Lowercase repository path (`owner/name`, or nested `group/sub/project`). */
  name: string;
}

function pushRepository(remoteUrl: string): PushRepository | null {
  const parsed = parseGitRemote(remoteUrl);
  if (!parsed) return null;
  return { host: parsed.host, name: parsed.path };
}

function repositoryKey(repo: PushRepository): string {
  return `${repo.host}/${repo.name}`;
}

function client(deps: PushSecretScanDeps, signal: AbortSignal) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  return createManagementClient({
    baseUrl: deps.baseUrl,
    agentId: deps.agentId,
    agentSecret: deps.agentSecret,
    retry: false,
    fetchImpl: (input, init) => fetchImpl(input, { ...init, signal }),
  });
}

/** Write a private file whole: an exclusive temp file, then a rename. */
export function writePrivateFile(path: string, content: string): void {
  const tmp = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try {
      writeSync(fd, content, 0, 'utf-8');
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (error) {
    removeQuietly(tmp);
    throw error;
  }
}

// ── The switch ──────────────────────────────────────────────────────────────

interface StoredSwitch {
  scan: boolean;
  at: string;
}

/** Stored answers are per Management, agent and repository. */
function switchStoreKey(deps: PushSecretScanDeps, repo: PushRepository) {
  return `${deps.baseUrl}|${deps.agentId}|${repositoryKey(repo)}`;
}

function readSwitchStore(dir: string): Record<string, StoredSwitch> {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, SWITCH_FILE), 'utf8')) as {
      entries?: Record<string, StoredSwitch>;
    };
    return parsed.entries && typeof parsed.entries === 'object'
      ? parsed.entries
      : {};
  } catch {
    return {};
  }
}

function storeSwitchAnswers(
  dir: string,
  answers: Array<{ key: string; scan: boolean }>,
  now: number,
): void {
  if (answers.length === 0) return;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const entries = readSwitchStore(dir);
    for (const { key, scan } of answers) {
      entries[key] = { scan, at: new Date(now).toISOString() };
    }
    const kept = Object.entries(entries)
      .sort(([, a], [, b]) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .slice(0, SWITCH_STORE_MAX);
    writePrivateFile(
      join(dir, SWITCH_FILE),
      `${JSON.stringify({ version: 1, entries: Object.fromEntries(kept) })}\n`,
    );
  } catch {
    // The stored answer is a fallback; a write that fails costs nothing now.
  }
}

/**
 * Management's answer for one repository, or null when it gave none in time
 * or answered with an error.
 */
async function askSwitch(
  deps: PushSecretScanDeps,
  repo: PushRepository,
): Promise<boolean | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SWITCH_TIMEOUT_MS);
  try {
    const { data, error } = await client(deps, controller.signal).GET(
      '/observations/commit-secret-scan/switch',
      { params: { query: { repo: repo.name, host: repo.host } } },
    );
    if (error || typeof data?.scan !== 'boolean') return null;
    return data.scan;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether to scan each repository: Management's answer, else the answer
 * stored for it, else no. Every answer Management gives is stored.
 */
export async function readSwitches(
  deps: PushSecretScanDeps,
  repos: PushRepository[],
): Promise<Map<string, boolean>> {
  const dir = deps.configDir ?? defaultConfigDir();
  const now = deps.now?.() ?? Date.now();
  const answers = await Promise.all(repos.map((repo) => askSwitch(deps, repo)));
  const stored = readSwitchStore(dir);
  const out = new Map<string, boolean>();
  const fresh: Array<{ key: string; scan: boolean }> = [];
  repos.forEach((repo, index) => {
    const key = switchStoreKey(deps, repo);
    const answer = answers[index];
    if (answer !== null) {
      fresh.push({ key, scan: answer });
      out.set(repositoryKey(repo), answer);
    } else {
      out.set(repositoryKey(repo), stored[key]?.scan === true);
    }
  });
  storeSwitchAnswers(dir, fresh, now);
  return out;
}

// ── The report and the spool ───────────────────────────────────────────────

/** The report body, as the route takes it. */
export interface SecretScanReportBody {
  kind: 'commit_secret_scan';
  host?: 'gitlab.com';
  repo_full_name: string;
  pattern_set: { id: string; version: number; digest: string };
  push_blocked: boolean;
  commits: Array<{
    commit_sha: string;
    outcome: CommitScanResult['outcome'];
    reason?: NotScannedReason;
    findings?: Array<{ rule_id: string; path: string }>;
    findings_truncated?: number;
    counts: {
      files: number;
      added_lines: number;
      added_bytes: number;
      binary_files_skipped: number;
    };
    scanned_at: string;
  }>;
}

export function reportBody(input: {
  host?: string;
  repoFullName: string;
  pushBlocked: boolean;
  commits: readonly CommitScanResult[];
  scannedAt: Date;
}): SecretScanReportBody {
  return {
    kind: 'commit_secret_scan',
    ...(input.host === 'gitlab.com' ? { host: input.host } : {}),
    repo_full_name: input.repoFullName,
    pattern_set: {
      id: SECRET_SCAN_PATTERN_SET.id,
      version: SECRET_SCAN_PATTERN_SET.version,
      digest: SECRET_SCAN_PATTERN_SET.digest,
    },
    push_blocked: input.pushBlocked,
    commits: input.commits.map((commit) => {
      const named = commit.findings.filter(
        (f) => f.path.length <= REPORT_PATH_MAX,
      );
      const truncated =
        commit.findingsTruncated + commit.findings.length - named.length;
      return {
        commit_sha: commit.commitSha,
        outcome: commit.outcome,
        ...(commit.reason ? { reason: commit.reason } : {}),
        ...(named.length > 0
          ? {
              findings: named.map((f) => ({
                rule_id: f.ruleId,
                path: f.path,
              })),
            }
          : {}),
        ...(truncated > 0 ? { findings_truncated: truncated } : {}),
        counts: {
          files: commit.counts.files,
          added_lines: commit.counts.addedLines,
          added_bytes: commit.counts.addedBytes,
          binary_files_skipped: commit.counts.binaryFilesSkipped,
        },
        scanned_at: input.scannedAt.toISOString(),
      };
    }),
  };
}

/** The access-or-content push stop reasons reported to Management (#2280). */
export type PushBlockReason =
  | 'credential_absent'
  | 'credential_unavailable'
  | 'revoked_on_machine'
  | 'agent_not_recognized'
  | 'credential_revoked'
  | 'secret_scan_match';

/** The blocked-push report body, as POST /v1/observations/push-blocked takes it. */
export interface PushBlockedReportBody {
  kind: 'push_blocked';
  repo_full_name: string;
  reason: PushBlockReason;
  blocked_at: string;
  plugin: ReportingPlugin;
  salt: string;
  branch_digest: string | null;
  push: {
    head_sha: string;
    commit_shas: string[];
    commits_outgoing: number | null;
  };
}

/** Report kinds the shared outbox carries (#2277 + #2280). */
export type OutboxReportKind = 'commit_secret_scan' | 'push_blocked';
export type OutboxReportBody = SecretScanReportBody | PushBlockedReportBody;

/** What happened to one report: sent, kept to send again, or dropped. */
export type SendOutcome = 'sent' | 'retry' | 'drop';

async function sendOutboxReport(
  deps: PushSecretScanDeps,
  body: OutboxReportBody,
  timeoutMs: number,
): Promise<SendOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const api = client(deps, controller.signal);
    const { error, response } =
      body.kind === 'push_blocked'
        ? await api.POST('/observations/push-blocked', { body })
        : await api.POST('/observations/commit-secret-scan', { body });
    if (!error) return 'sent';
    const status = response.status;
    // A report Management refuses, or an agent it no longer knows, will never
    // be taken. Anything else may pass later.
    if (status === 429 || status >= 500) return 'retry';
    return 'drop';
  } catch {
    return 'retry';
  } finally {
    clearTimeout(timer);
  }
}

interface SpooledReport {
  version: 1;
  /** Absent on legacy #2341 scan entries, which read as `commit_secret_scan`. */
  kind?: OutboxReportKind;
  base_url: string;
  agent_id: string;
  created_at: string;
  body: OutboxReportBody;
}

function spoolOutboxReport(
  deps: PushSecretScanDeps,
  body: OutboxReportBody,
): void {
  try {
    const dir = join(deps.configDir ?? defaultConfigDir(), SPOOL_DIR);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const entry: SpooledReport = {
      version: 1,
      kind: body.kind,
      base_url: deps.baseUrl,
      agent_id: deps.agentId,
      created_at: new Date(deps.now?.() ?? Date.now()).toISOString(),
      body,
    };
    writePrivateFile(
      join(dir, `${randomUUID()}.json`),
      `${JSON.stringify(entry)}\n`,
    );
  } catch {
    // Nowhere to keep it: the merge check holds the commit as missing.
  }
}

/**
 * Send any outbox report now, or keep it in the shared spool (`secret-scan-outbox`)
 * for the next hook when Management is unreachable, busy or returns 5xx.
 */
export async function deliverOutboxReport(
  deps: PushSecretScanDeps,
  body: OutboxReportBody,
): Promise<SendOutcome> {
  const outcome = await sendOutboxReport(deps, body, REPORT_TIMEOUT_MS);
  if (outcome === 'retry') spoolOutboxReport(deps, body);
  return outcome;
}

/** Send a secret-scan report now, or keep it in the spool for the next hook. */
export async function deliverReport(
  deps: PushSecretScanDeps,
  body: SecretScanReportBody,
): Promise<SendOutcome> {
  return deliverOutboxReport(deps, body);
}

function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Already gone, or another hook sent it first.
  }
}

function parseSpooledBody(
  entry: Partial<SpooledReport>,
): OutboxReportBody | null {
  const body = entry.body as { kind?: unknown } | null | undefined;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  const declared = entry.kind;
  if (
    declared !== undefined &&
    declared !== 'commit_secret_scan' &&
    declared !== 'push_blocked'
  ) {
    return null;
  }
  const kind = declared ?? 'commit_secret_scan';
  if (body.kind !== kind) return null;
  return body as OutboxReportBody;
}

/**
 * Send spooled reports (both secret-scan and blocked-push): at most
 * `SPOOL_FLUSH_MAX`, for at most `SPOOL_FLUSH_BUDGET_MS`. Legacy #2341 scan
 * entries with no `kind` field still read as `commit_secret_scan`. A report
 * older than seven days is dropped. A report from another agent or another
 * Management stays for its own plugin until it is that old.
 */
export async function flushReportOutbox(
  deps: PushSecretScanDeps,
): Promise<{ sent: number; kept: number; dropped: number }> {
  const result = { sent: 0, kept: 0, dropped: 0 };
  const dir = join(deps.configDir ?? defaultConfigDir(), SPOOL_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return result;
  }
  const started = deps.now?.() ?? Date.now();
  const deadline = started + SPOOL_FLUSH_BUDGET_MS;
  let attempts = 0;
  for (const name of names.sort()) {
    const path = join(dir, name);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed)
    ) {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    const entry = parsed as Partial<SpooledReport>;
    const created =
      typeof entry.created_at === 'string'
        ? Date.parse(entry.created_at)
        : Number.NaN;
    if (
      entry.version !== 1 ||
      !Number.isFinite(created) ||
      started - created > SPOOL_MAX_AGE_MS
    ) {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    if (entry.base_url !== deps.baseUrl || entry.agent_id !== deps.agentId) {
      result.kept += 1;
      continue;
    }
    const body = parseSpooledBody(entry);
    if (body === null) {
      removeQuietly(path);
      result.dropped += 1;
      continue;
    }
    const left = deadline - (deps.now?.() ?? Date.now());
    if (attempts >= SPOOL_FLUSH_MAX || left <= 0) {
      result.kept += 1;
      continue;
    }
    attempts += 1;
    const outcome = await sendOutboxReport(deps, body, left);
    if (outcome === 'retry') {
      result.kept += 1;
      continue;
    }
    removeQuietly(path);
    if (outcome === 'sent') result.sent += 1;
    else result.dropped += 1;
  }
  return result;
}

/** Back-compat alias for the shared outbox flusher. */
export const flushSecretScanSpool = flushReportOutbox;

// ── The block message ──────────────────────────────────────────────────────

/** A path as the message shows it: control characters escaped. */
function shownPath(path: string): string {
  return path.replace(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: escaping them is the point
    /[\u0000-\u001f\u007f`]/g,
    (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`,
  );
}

function describeFinding(f: {
  ruleId: string | null;
  path: string | null;
  sha: string;
}): string {
  const commit = `in commit ${f.sha.slice(0, 12)}`;
  if (f.ruleId === null) return `a secret pattern ${commit}`;
  const label = secretCategory(f.ruleId)?.label ?? 'a secret';
  const where = f.path === null ? '' : ` in \`${shownPath(f.path)}\``;
  return `the pattern for ${label}, rule \`${f.ruleId}\`,${where} ${commit}`;
}

/** The matches the message lists, first ten, and how many more there are. */
function listedMatches(commits: readonly CommitScanResult[]): {
  shown: string[];
  more: number;
} {
  const matches: Array<{
    ruleId: string | null;
    path: string | null;
    sha: string;
  }> = [];
  let unlisted = 0;
  for (const commit of commits) {
    if (commit.outcome !== 'findings') continue;
    for (const f of commit.findings) {
      matches.push({ ruleId: f.ruleId, path: f.path, sha: commit.commitSha });
    }
    unlisted += commit.findingsTruncated;
    // Every match past the limit: name the commit at least.
    if (commit.findings.length === 0) {
      matches.push({ ruleId: null, path: null, sha: commit.commitSha });
      unlisted = Math.max(0, unlisted - 1);
    }
  }
  const shown = matches.slice(0, MESSAGE_FINDINGS_MAX).map(describeFinding);
  return { shown, more: matches.length - shown.length + unlisted };
}

/**
 * The block, per section 4 of the design: the rule, the path and the commit,
 * never the matched text or the line.
 */
export function blockMessage(commits: readonly CommitScanResult[]): string {
  const { shown, more } = listedMatches(commits);
  const tail = more > 0 ? `; and ${more} more` : '';
  return [
    'Spellguard blocked this push.',
    `Its secret scan matched ${shown.join('; ')}${tail}.`,
    'Spellguard does not show the matched text.',
    "Remove the value from the commit that added it: amend that commit, or squash this branch's unpushed commits into one that does not contain it.",
    'A later commit that deletes it is not enough, because each commit is scanned on its own.',
    'If the value is a real credential, treat it as exposed and rotate it.',
    'If it is a test value, build it at run time instead of writing it as a literal.',
    'Then push again, with git push as a command of its own.',
  ].join(' ');
}

/** The block for a push whose commits can't be listed before it runs. */
export function unscannableMessage(
  why: NonNullable<GithubPushTarget['unscannable']>,
): string {
  return why === 'commits_change_first'
    ? [
        'Spellguard blocked this push.',
        'Its secret scan reads the commits a push sends before the command runs, so it cannot scan commits that this command makes or changes before it pushes.',
        'Run the git commands that make or change commits first, then run git push as a command of its own.',
      ].join(' ')
    : [
        'Spellguard blocked this push.',
        'Its secret scan could not tell from the command which directory the push runs in, so it cannot list the commits the push sends.',
        "Run git push as a command of its own, from the repository's directory or with git -C and the repository's absolute path.",
      ].join(' ');
}

// ── The hook's step ────────────────────────────────────────────────────────

export type PushSecretScanVerdict =
  | { decision: 'allow' }
  | { decision: 'block'; message: string };

/** One scanned push target's commits, exposed so blocked-push reports reuse them (#2280). */
export interface ScannedPushCommits {
  target: GithubPushTarget;
  /** Outgoing commit SHAs listed by the scanner, oldest first. */
  commitShas: string[];
  /** Whether older commits were omitted by `maxCommits`. */
  commitsOmitted: boolean;
  /** True when at least one commit in this push matched a secret pattern. */
  hasFindings: boolean;
}

export interface PushSecretScanRun {
  /** Whether the scan's results block the push. */
  verdict: PushSecretScanVerdict;
  /**
   * Each push target the scan actually listed commits for, so a blocked-push
   * report can reuse the commit list without running `git rev-list` twice.
   */
  scannedTargets: readonly ScannedPushCommits[];
  /**
   * Send the reports, given whether the push was blocked in the end. Sends
   * nothing when no repository was scanned.
   */
  report(pushBlocked: boolean): Promise<void>;
}

interface ScannedTarget {
  repo: PushRepository;
  commits: CommitScanResult[];
}

const OUTCOME_PRIORITY: Record<CommitScanResult['outcome'], number> = {
  not_scanned: 0,
  clean: 1,
  findings: 2,
};

function mergeCommitScanResult(
  existing: CommitScanResult,
  incoming: CommitScanResult,
  maxFindingsPerCommit: number,
): CommitScanResult {
  const existingRank = OUTCOME_PRIORITY[existing.outcome];
  const incomingRank = OUTCOME_PRIORITY[incoming.outcome];
  if (incomingRank > existingRank) return incoming;
  if (incomingRank < existingRank || existing.outcome !== 'findings') {
    return existing;
  }
  const merged = new Map<string, CommitScanResult['findings'][number]>();
  for (const f of [...existing.findings, ...incoming.findings]) {
    const key = `${f.ruleId}\u0000${f.path}`;
    if (!merged.has(key)) merged.set(key, f);
  }
  const all = [...merged.values()];
  const kept = all.slice(0, maxFindingsPerCommit);
  return {
    ...existing,
    findings: kept,
    findingsTruncated:
      all.length -
      kept.length +
      Math.max(existing.findingsTruncated, incoming.findingsTruncated),
  };
}

/**
 * Read the switch for each repository the command pushes to, and scan the
 * pushes whose repository answered on. A repository Spellguard can't name,
 * one that answered off, and a push that sends nothing get no scan and no
 * report. One time budget covers every push in the command.
 */
export async function runPushSecretScan(
  targets: readonly GithubPushTarget[],
  deps: PushSecretScanDeps,
): Promise<PushSecretScanRun> {
  // Only hosts understood by the report endpoint can opt into scanning.
  const named = targets
    .map((target) => ({ target, repo: pushRepository(target.remoteUrl) }))
    .filter(
      (entry): entry is { target: GithubPushTarget; repo: PushRepository } =>
        entry.repo !== null &&
        (entry.repo.host === 'github.com' || entry.repo.host === 'gitlab.com'),
    );
  const distinct = [
    ...new Map(named.map((entry) => [repositoryKey(entry.repo), entry.repo])),
  ].map(([, repo]) => repo);
  const switches =
    distinct.length > 0 ? await readSwitches(deps, distinct) : new Map();

  const limits: ScanLimits = { ...DEFAULT_SCAN_LIMITS, ...deps.limits };
  const now = () => deps.now?.() ?? Date.now();
  const deadline = now() + limits.timeMs;
  const scanned: ScannedTarget[] = [];
  const scannedTargets: ScannedPushCommits[] = [];
  let unscannable: GithubPushTarget['unscannable'];
  for (const { target, repo } of named) {
    if (switches.get(repositoryKey(repo)) !== true) continue;
    if (target.unscannable || target.cwd === null) {
      unscannable ??= target.unscannable ?? 'directory_unknown';
      continue;
    }
    const scan: PushScan = await scanPush({
      cwd: target.cwd,
      args: target.args,
      env: deps.env ?? process.env,
      limits: { ...limits, timeMs: Math.max(1, deadline - now()) },
    });
    if (scan.kind === 'scanned' && scan.commits.length > 0) {
      scanned.push({ repo, commits: scan.commits });
      scannedTargets.push({
        target,
        commitShas: scan.commits.map((c) => c.commitSha),
        commitsOmitted: scan.commitsOmitted,
        hasFindings: scan.commits.some((c) => c.outcome === 'findings'),
      });
    }
  }

  // One entry per repository, each commit once, however many pushes in the
  // command sent it. Prefer the higher-signal outcome (`findings` > `clean` >
  // `not_scanned`) so an incomplete earlier push never masks a later match.
  const byRepo = new Map<string, ScannedTarget>();
  for (const entry of scanned) {
    const key = repositoryKey(entry.repo);
    const kept = byRepo.get(key) ?? { repo: entry.repo, commits: [] };
    const indexBySha = new Map(
      kept.commits.map((c, index) => [c.commitSha, index]),
    );
    for (const commit of entry.commits) {
      const existingIndex = indexBySha.get(commit.commitSha);
      if (existingIndex === undefined) {
        indexBySha.set(commit.commitSha, kept.commits.length);
        kept.commits.push(commit);
      } else {
        kept.commits[existingIndex] = mergeCommitScanResult(
          kept.commits[existingIndex],
          commit,
          limits.maxFindingsPerCommit,
        );
      }
    }
    byRepo.set(key, kept);
  }
  const all = [...byRepo.values()].flatMap((entry) => entry.commits);
  const scannedAt = new Date(now());
  const verdict: PushSecretScanVerdict = all.some(
    (commit) => commit.outcome === 'findings',
  )
    ? { decision: 'block', message: blockMessage(all) }
    : unscannable
      ? { decision: 'block', message: unscannableMessage(unscannable) }
      : { decision: 'allow' };
  return {
    verdict,
    scannedTargets,
    async report(pushBlocked) {
      const bodies: SecretScanReportBody[] = [];
      for (const entry of byRepo.values()) {
        for (let at = 0; at < entry.commits.length; at += REPORT_COMMITS_MAX) {
          bodies.push(
            reportBody({
              host: entry.repo.host,
              repoFullName: entry.repo.name,
              pushBlocked,
              commits: entry.commits.slice(at, at + REPORT_COMMITS_MAX),
              scannedAt,
            }),
          );
        }
      }
      await Promise.all(bodies.map((body) => deliverReport(deps, body)));
    },
  };
}
