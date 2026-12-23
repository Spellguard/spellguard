// SPDX-License-Identifier: Apache-2.0

/**
 * Blocked push reporting in the PreToolUse hook (#2280,
 * internal design notes, sections 1–3).
 *
 * When the hook stops a `git push` because of the agent's access or the
 * push's content, this module builds one `push_blocked` report per stopped
 * push and delivers it to `POST /v1/observations/push-blocked` through the
 * shared outbox (`secret-scan-outbox`).
 *
 * Privacy invariants (lead decisions D3 and D40.6):
 * - The destination branch name never leaves the machine: the plugin mints a
 *   32-byte random salt per report and sends only `saltedBranchDigest(salt,
 *   branch)`, matching Management's `saltedDigest(salt, 'branch', branch)`.
 * - Command text, remote URLs, tokens, token ids and file paths never appear
 *   in the report body, the 10-minute dedupe cache (`push-blocked-sent.json`)
 *   or the outbox.
 *
 * Byte-identical in the Claude Code and Codex plugins
 * (tests/unit/plugin/shared-file-parity.test.ts).
 */

import { execFile } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalizeGitRemote } from '@spellguard/coding-agent-core/lib/git-remote-canonicalizer';
import type { ReportingPlugin } from '@spellguard/coding-agent-core/lib/reporting-plugin';
import {
  type PushArgs,
  listOutgoingCommits,
  parsePushArgs,
  scannerGitArgs,
  scannerGitEnv,
} from '@spellguard/secret-scan/git';
import { defaultConfigDir } from './config-store';
import {
  type GithubPushTarget,
  type PushBlockReason,
  type PushBlockedReportBody,
  type PushSecretScanDeps,
  type ScannedPushCommits,
  deliverOutboxReport,
  writePrivateFile,
} from './push-secret-scan';

/** The 10-minute per-plugin dedupe file (mode 0600, max 200 entries). */
export const BLOCKED_DEDUPE_FILE = 'push-blocked-sent.json';
export const BLOCKED_DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const BLOCKED_DEDUPE_MAX = 200;
/** Server-enforced cap on commits named in one blocked-push report. */
const BLOCKED_REPORT_MAX_COMMITS = 100;
/** Local git budget when listing commits / head for a blocked push. */
const LOCAL_GIT_BUDGET_MS = 1_500;

const LOWER_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HEX64 = /^[0-9a-f]{64}$/;
const REPO_NAME = /^[a-z0-9._-]+\/[a-z0-9._-]+$/;

/** 32 random bytes as 64 lowercase hex characters: a per-report salt. */
export function newReportSalt(): string {
  return randomBytes(32).toString('hex');
}

/**
 * HMAC-SHA-256 of `"branch\n" + branch` keyed with the 32-byte salt.
 * Matches `saltedDigest(salt, 'branch', branch)` on Management so a customer
 * holding the branch name and the signed statement can verify the digest.
 */
export function saltedBranchDigest(salt: string, branch: string): string {
  if (!HEX64.test(salt)) throw new Error('salt must be 64 lowercase hex');
  return createHmac('sha256', Buffer.from(salt, 'hex'))
    .update(`branch\n${branch}`, 'utf8')
    .digest('hex');
}

// ── Destination branch resolution (stays local; only its digest leaves) ─────

const LONG_OPTIONS = [
  '--all',
  '--branches',
  '--prune',
  '--no-prune',
  '--mirror',
  '--dry-run',
  '--no-dry-run',
  '--porcelain',
  '--delete',
  '--no-delete',
  '--tags',
  '--no-tags',
  '--follow-tags',
  '--no-follow-tags',
  '--signed',
  '--no-signed',
  '--atomic',
  '--no-atomic',
  '--push-option',
  '--no-push-option',
  '--receive-pack',
  '--exec',
  '--force',
  '--no-force',
  '--force-with-lease',
  '--no-force-with-lease',
  '--force-if-includes',
  '--no-force-if-includes',
  '--repo',
  '--set-upstream',
  '--no-set-upstream',
  '--thin',
  '--no-thin',
  '--quiet',
  '--verbose',
  '--progress',
  '--no-progress',
  '--recurse-submodules',
  '--no-recurse-submodules',
  '--verify',
  '--no-verify',
  '--ipv4',
  '--ipv6',
] as const;

const LONG_WITH_SEPARATE_VALUE = new Set([
  '--push-option',
  '--receive-pack',
  '--exec',
  '--repo',
]);

function resolveLongOption(written: string): string | undefined {
  if ((LONG_OPTIONS as readonly string[]).includes(written)) return written;
  const matches = LONG_OPTIONS.filter((opt) => opt.startsWith(written));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Matches `readShortCluster` in `@spellguard/secret-scan/git`: only `-...o` takes the next word. */
function shortClusterTakesNext(word: string): boolean {
  const letters = word.slice(1);
  for (let at = 0; at < letters.length; at += 1) {
    if (letters[at] === 'o') return at === letters.length - 1;
  }
  return false;
}

/** Positional arguments after `git push`, preserving refspec words. */
function pushPositionals(args: readonly string[]): string[] {
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (word === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!word.startsWith('-') || word === '-') {
      positionals.push(word);
      continue;
    }
    if (word.startsWith('--')) {
      const eq = word.indexOf('=');
      if (eq < 0) {
        const resolved = resolveLongOption(word);
        if (resolved && LONG_WITH_SEPARATE_VALUE.has(resolved)) i += 1;
      }
    } else if (shortClusterTakesNext(word)) {
      i += 1;
    }
  }
  return positionals;
}

export interface LocalGitBranchContext {
  currentBranch: string | null;
  pushDefault: string;
  hasCustomPushRefspec: boolean;
  isMirrorRemote: boolean;
}

function normalizeBranchDestination(
  raw: string,
  currentBranch: string | null,
): string | null {
  if (raw === '' || raw === 'HEAD' || raw === '@') return currentBranch;
  if (raw.startsWith('refs/heads/')) {
    const name = raw.slice('refs/heads/'.length);
    return name.length > 0 ? name : null;
  }
  if (raw.startsWith('refs/')) return null;
  if (LOWER_SHA.test(raw.toLowerCase())) return null;
  return raw;
}

/**
 * The single destination branch a push targets, or null when the push does
 * not have exactly one destination branch the hook can name.
 */
export function destinationBranch(
  args: readonly string[],
  ctx: LocalGitBranchContext,
): string | null {
  const parsed = parsePushArgs(args);
  if (
    parsed.mirror ||
    parsed.allBranches ||
    parsed.tags ||
    parsed.deleteRefs ||
    parsed.dryRun ||
    parsed.unreadable !== undefined
  ) {
    return null;
  }
  const refspecs = pushPositionals(args).slice(1);
  if (refspecs.length === 0) {
    if (
      ctx.isMirrorRemote ||
      ctx.hasCustomPushRefspec ||
      ctx.pushDefault === 'matching' ||
      ctx.pushDefault === 'nothing'
    ) {
      return null;
    }
    return ctx.currentBranch;
  }
  if (refspecs.length !== 1) return null;
  const word = refspecs[0];
  if (word === 'tag' || word.startsWith('^') || word.includes('*')) return null;
  const stripped = word.startsWith('+') ? word.slice(1) : word;
  if (stripped === '' || stripped === ':') return null;
  const colon = stripped.lastIndexOf(':');
  if (colon >= 0) {
    const src = stripped.slice(0, colon);
    const dst = stripped.slice(colon + 1);
    if (src === '' || dst === '') return null;
    return normalizeBranchDestination(dst, ctx.currentBranch);
  }
  return normalizeBranchDestination(stripped, ctx.currentBranch);
}

// ── Local git queries (bounded, never prompts or fetches) ───────────────────

function runLocalGit(
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv | undefined,
  timeoutMs: number,
): Promise<{ ok: true; stdout: string } | { ok: false }> {
  return new Promise((resolve) => {
    if (timeoutMs <= 0) {
      resolve({ ok: false });
      return;
    }
    execFile(
      'git',
      scannerGitArgs(args),
      {
        cwd,
        env: scannerGitEnv(env),
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
      },
      (err, stdout) => {
        if (err) resolve({ ok: false });
        else resolve({ ok: true, stdout });
      },
    );
  });
}

function parseGitConfigForRemote(
  raw: string,
  parsed: PushArgs,
  currentBranch: string | null,
): LocalGitBranchContext {
  const values = new Map<string, string>();
  const remotes = new Set<string>();
  const remoteByUrl = new Map<string, string>();
  const remotesWithPushRefspec = new Set<string>();
  const mirrorRemotes = new Set<string>();
  for (const entry of raw.split('\u0000')) {
    if (entry === '') continue;
    const nl = entry.indexOf('\n');
    const key = nl < 0 ? entry : entry.slice(0, nl);
    const val = nl < 0 ? '' : entry.slice(nl + 1);
    values.set(key, val);
    if (!key.startsWith('remote.')) continue;
    const dot = key.lastIndexOf('.');
    if (dot <= 'remote.'.length) continue;
    const name = key.slice('remote.'.length, dot);
    const variable = key.slice(dot + 1);
    remotes.add(name);
    if (variable === 'url' || variable === 'pushurl')
      remoteByUrl.set(val, name);
    if (variable === 'push') remotesWithPushRefspec.add(name);
    if (variable === 'mirror') {
      if (val.toLowerCase() === 'true') mirrorRemotes.add(name);
      else mirrorRemotes.delete(name);
    }
  }
  const remote = resolveRemoteName(
    parsed,
    currentBranch,
    values,
    remotes,
    remoteByUrl,
  );
  return {
    currentBranch,
    pushDefault: values.get('push.default') ?? 'simple',
    hasCustomPushRefspec: remote !== null && remotesWithPushRefspec.has(remote),
    isMirrorRemote: remote !== null && mirrorRemotes.has(remote),
  };
}

function resolveRemoteName(
  parsed: PushArgs,
  currentBranch: string | null,
  values: Map<string, string>,
  remotes: Set<string>,
  remoteByUrl: Map<string, string>,
): string | null {
  if (parsed.repository !== undefined) {
    if (remotes.has(parsed.repository)) return parsed.repository;
    return remoteByUrl.get(parsed.repository) ?? null;
  }
  const chosen =
    (currentBranch !== null
      ? values.get(`branch.${currentBranch}.pushremote`)
      : undefined) ??
    values.get('remote.pushdefault') ??
    (currentBranch !== null
      ? values.get(`branch.${currentBranch}.remote`)
      : undefined) ??
    'origin';
  return remotes.has(chosen) ? chosen : null;
}

async function resolveFirstSourceSha(
  cwd: string,
  parsed: PushArgs,
  env: NodeJS.ProcessEnv | undefined,
  deadline: number,
): Promise<string | null> {
  const first = parsed.sources.find((s) => s.kind === 'expression');
  const candidates =
    first && first.kind === 'expression' && !first.expression.startsWith('-')
      ? [first.expression, 'HEAD']
      : ['HEAD'];
  for (const expr of candidates) {
    const res = await runLocalGit(
      ['rev-parse', '--verify', '--end-of-options', `${expr}^{commit}`],
      cwd,
      env,
      deadline - Date.now(),
    );
    if (!res.ok) continue;
    const sha = res.stdout.trim().toLowerCase();
    if (LOWER_SHA.test(sha)) return sha;
  }
  return null;
}

async function resolveBranchContext(
  cwd: string,
  parsed: PushArgs,
  env: NodeJS.ProcessEnv | undefined,
  deadline: number,
): Promise<LocalGitBranchContext> {
  const remaining = deadline - Date.now();
  const [headRes, cfgRes] = await Promise.all([
    runLocalGit(['symbolic-ref', '-q', 'HEAD'], cwd, env, remaining),
    runLocalGit(['config', '-z', '--list'], cwd, env, remaining),
  ]);
  const ref = headRes.ok ? headRes.stdout.trim() : '';
  const currentBranch = ref.startsWith('refs/heads/')
    ? ref.slice('refs/heads/'.length)
    : null;
  if (!cfgRes.ok) {
    return {
      currentBranch,
      pushDefault: 'simple',
      hasCustomPushRefspec: false,
      isMirrorRemote: false,
    };
  }
  return parseGitConfigForRemote(cfgRes.stdout, parsed, currentBranch);
}

function dedupeNewestFirst(shasOldestFirst: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = shasOldestFirst.length - 1; i >= 0; i -= 1) {
    const sha = shasOldestFirst[i].toLowerCase();
    if (!LOWER_SHA.test(sha) || seen.has(sha)) continue;
    seen.add(sha);
    out.push(sha);
    if (out.length >= BLOCKED_REPORT_MAX_COMMITS) break;
  }
  return out;
}

export interface BlockedPushResolved {
  headSha: string;
  commitShas: string[];
  commitsOutgoing: number | null;
  branch: string | null;
}

/**
 * Resolve the commits, head and local destination branch for one stopped
 * push. Returns null when no commit SHA can be resolved (no directory,
 * unborn branch, or not a git repository).
 */
export async function resolveBlockedPush(
  target: GithubPushTarget,
  opts: {
    env?: NodeJS.ProcessEnv;
    knownScan?: ScannedPushCommits;
    budgetMs?: number;
  } = {},
): Promise<BlockedPushResolved | null> {
  const deadline = Date.now() + (opts.budgetMs ?? LOCAL_GIT_BUDGET_MS);
  const parsed = parsePushArgs(target.args);

  if (opts.knownScan && opts.knownScan.commitShas.length > 0) {
    const commitShas = dedupeNewestFirst(opts.knownScan.commitShas);
    if (commitShas.length === 0) return null;
    const [headSha, branchCtx] =
      target.cwd !== null
        ? await Promise.all([
            resolveFirstSourceSha(target.cwd, parsed, opts.env, deadline),
            resolveBranchContext(target.cwd, parsed, opts.env, deadline),
          ])
        : [null, null];
    return {
      headSha: headSha ?? commitShas[0],
      commitShas,
      commitsOutgoing: opts.knownScan.commitsOmitted
        ? null
        : opts.knownScan.commitShas.length,
      branch: branchCtx ? destinationBranch(target.args, branchCtx) : null,
    };
  }

  if (target.cwd === null) return null;
  const [headSha, branchCtx, outgoing] = await Promise.all([
    resolveFirstSourceSha(target.cwd, parsed, opts.env, deadline),
    resolveBranchContext(target.cwd, parsed, opts.env, deadline),
    listOutgoingCommits({
      cwd: target.cwd,
      args: target.args,
      env: opts.env,
      deadline,
      maxCommits: BLOCKED_REPORT_MAX_COMMITS,
    }),
  ]);
  const branch = destinationBranch(target.args, branchCtx);
  if (outgoing.kind === 'commits' && outgoing.shas.length > 0) {
    const commitShas = dedupeNewestFirst(outgoing.shas);
    if (commitShas.length === 0) return null;
    return {
      headSha: headSha ?? commitShas[0],
      commitShas,
      commitsOutgoing: outgoing.omitted ? null : outgoing.shas.length,
      branch,
    };
  }
  if (!headSha) return null;
  return {
    headSha,
    commitShas: [headSha],
    commitsOutgoing: outgoing.kind === 'error' ? null : 0,
    branch,
  };
}

// ── 10-minute dedupe store (`push-blocked-sent.json`) ───────────────────────

function dedupeKey(
  deps: Pick<PushSecretScanDeps, 'baseUrl' | 'agentId'>,
  body: PushBlockedReportBody,
): string {
  const shas = [...body.push.commit_shas].sort().join(',');
  return `${deps.baseUrl}|${deps.agentId}|${body.repo_full_name}|${body.reason}|${shas}`;
}

function readDedupeStore(dir: string): Record<string, string> {
  try {
    const parsed = JSON.parse(
      readFileSync(join(dir, BLOCKED_DEDUPE_FILE), 'utf8'),
    ) as { entries?: Record<string, string> };
    return parsed.entries && typeof parsed.entries === 'object'
      ? parsed.entries
      : {};
  } catch {
    return {};
  }
}

function isRecentlySent(
  entries: Record<string, string>,
  key: string,
  now: number,
): boolean {
  const ts = entries[key];
  if (typeof ts !== 'string') return false;
  const at = Date.parse(ts);
  return Number.isFinite(at) && now - at < BLOCKED_DEDUPE_WINDOW_MS;
}

function recordDedupeKeys(
  dir: string,
  keys: readonly string[],
  now: number,
): void {
  if (keys.length === 0) return;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const existing = readDedupeStore(dir);
    const nowIso = new Date(now).toISOString();
    for (const key of keys) existing[key] = nowIso;
    const kept = Object.entries(existing)
      .filter(([, ts]) => {
        const at = Date.parse(ts);
        return Number.isFinite(at) && now - at < BLOCKED_DEDUPE_WINDOW_MS;
      })
      .sort(([, a], [, b]) => (a < b ? 1 : a > b ? -1 : 0))
      .slice(0, BLOCKED_DEDUPE_MAX);
    writePrivateFile(
      join(dir, BLOCKED_DEDUPE_FILE),
      `${JSON.stringify({ version: 1, entries: Object.fromEntries(kept) })}\n`,
    );
  } catch {
    // Dedupe is best-effort; server-side facts digest still dedupes per day.
  }
}

// ── Report building and delivery ────────────────────────────────────────────

function githubRepoName(remoteUrl: string): string | null {
  const canon = canonicalizeGitRemote(remoteUrl);
  if (!canon || canon.host !== 'github.com') return null;
  const name = `${canon.owner}/${canon.repo}`.toLowerCase();
  return REPO_NAME.test(name) ? name : null;
}

export interface BlockedPushReportItem {
  target: GithubPushTarget;
  reason: PushBlockReason;
  knownScan?: ScannedPushCommits;
}

/**
 * Build, dedupe and deliver blocked-push reports for every stopped push in
 * `items`. Best-effort: never throws and never alters the hook's block
 * decision.
 */
export async function reportBlockedPushes(input: {
  items: readonly BlockedPushReportItem[];
  plugin: ReportingPlugin;
  deps: PushSecretScanDeps;
}): Promise<{
  sent: number;
  spooled: number;
  deduped: number;
  skipped: number;
}> {
  const counts = { sent: 0, spooled: 0, deduped: 0, skipped: 0 };
  if (input.items.length === 0) return counts;
  const dir = input.deps.configDir ?? defaultConfigDir();
  const now = input.deps.now?.() ?? Date.now();
  const blockedAt = new Date(now).toISOString();
  const existing = readDedupeStore(dir);
  const toSend: Array<{ key: string; body: PushBlockedReportBody }> = [];
  const seenKeys = new Set<string>();

  for (const item of input.items) {
    const repoFullName = githubRepoName(item.target.remoteUrl);
    if (!repoFullName) {
      counts.skipped += 1;
      continue;
    }
    const resolved = await resolveBlockedPush(item.target, {
      env: input.deps.env,
      knownScan: item.knownScan,
    }).catch(() => null);
    if (!resolved) {
      counts.skipped += 1;
      continue;
    }
    const salt = newReportSalt();
    const branchDigest =
      resolved.branch !== null
        ? saltedBranchDigest(salt, resolved.branch)
        : null;
    const body: PushBlockedReportBody = {
      kind: 'push_blocked',
      repo_full_name: repoFullName,
      reason: item.reason,
      blocked_at: blockedAt,
      plugin: input.plugin,
      salt,
      branch_digest: branchDigest,
      push: {
        head_sha: resolved.headSha,
        commit_shas: resolved.commitShas,
        commits_outgoing: resolved.commitsOutgoing,
      },
    };
    const key = dedupeKey(input.deps, body);
    if (seenKeys.has(key) || isRecentlySent(existing, key, now)) {
      counts.deduped += 1;
      continue;
    }
    seenKeys.add(key);
    toSend.push({ key, body });
  }

  const deliveredKeys: string[] = [];
  await Promise.all(
    toSend.map(async ({ key, body }) => {
      const outcome = await deliverOutboxReport(input.deps, body);
      deliveredKeys.push(key);
      if (outcome === 'sent') counts.sent += 1;
      else if (outcome === 'retry') counts.spooled += 1;
      else counts.skipped += 1;
    }),
  );
  recordDedupeKeys(dir, deliveredKeys, now);
  return counts;
}
