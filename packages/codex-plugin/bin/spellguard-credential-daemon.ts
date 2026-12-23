// SPDX-License-Identifier: Apache-2.0

/**
 * Credential daemon — persistent AgentControlClient process.
 *
 * Spawned (detached) by session-start.ts so the long-running WebSocket
 * survives the hook subprocess exiting. The hook exits immediately after
 * spawning; this process stays alive as long as the socket is open.
 *
 * Usage:
 *   node spellguard-credential-daemon.ts <agentId> [--config-dir <path>] [--cwd <path>]
 *
 * The `--config-dir` flag overrides the default XDG config directory and
 * is used by unit tests to run the daemon in-process with an isolated
 * config.
 *
 * The `--cwd` flag, when present, points the daemon at a git working tree
 * so it can host the long-running commit watcher. Hosting the watcher here
 * (rather than in the SessionStart hook process, which exits seconds after
 * the hook returns) keeps it alive for the full Claude Code session
 * lifetime. Single-cwd-per-daemon
 * is intentional: each agent owns one daemon. If a user starts Claude
 * Code in repo A and then in repo B with the same agent, only repo A's
 * watcher runs — multi-cwd would need a sidecar IPC mechanism and is
 * deliberately out of scope. Operators who need both should configure
 * separate agents.
 *
 * PID file:  <config_dir>/agents/<agentId>.pid
 * Log file:  <config_dir>/agents/<agentId>.log
 *
 * Idempotency: if the PID file exists and the process is alive, the daemon
 * exits 0 immediately. The hook that spawns this binary is therefore safe
 * to call on every session-start without duplicating daemons.
 */

import { execFileSync, execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { AgentControlClient, isManagedBox } from '@spellguard/agent-control';
import type { GithubGrantsBundleFrame } from '@spellguard/agent-control';
import { emitCommitObservation } from '@spellguard/coding-agent-core/lib/commit-observation-emitter';
import { openEditStore } from '@spellguard/coding-agent-core/lib/edit-store';
import { resolveGitRoot } from '@spellguard/coding-agent-core/lib/git-root';
import { parseShowDiff } from '@spellguard/coding-agent-core/lib/git-show-parser';
import { checkLogAllRefUpdates } from '@spellguard/coding-agent-core/lib/log-all-ref-updates-probe';
import { resolveSshRewriteRepo } from '@spellguard/coding-agent-core/lib/ssh-remote-detect';
import { startCommitWatcher } from '@spellguard/coding-agent-core/monitors/commit-watcher';
import { AGENT_REPORT_PROFILE } from '../src/lib/agent-report-profile';
import { installCodexCredentialHelper } from '../src/lib/codex-credential-helper-install';
import {
  type SpellguardConfig,
  defaultConfigDir,
  markConfigRevoked,
  markConfigSuspended,
  readConfig,
  writeConfig,
  writeGitTokensFile,
} from '../src/lib/config-store';
import {
  type CredentialHandlerDeps,
  handleAuthFailedClose,
  handleConfigUpdate,
  handleCredentialRevoked,
  handleCredentialUpdate,
  handleSuspended,
  isHandshakeAuthRejection,
} from '../src/lib/credential-handlers';
import {
  type DaemonCredentialState,
  daemonArtifactId,
  startDaemonHealthReporter,
} from '../src/lib/daemon-spawn';
import { ensureStableHelper } from '../src/lib/env-file-writer';
import {
  clearGhSessionConfig,
  ghConfigDirPath,
  writeGhSessionConfig,
} from '../src/lib/gh-config-dir';
import {
  applyGithubGrantBundle,
  readActiveGithubGrantExpiryEntries,
  readActiveGithubGrantPrimaryToken,
  wiringExtraHosts,
} from '../src/lib/github-grant-generation';
import type {
  LoginRelayUpdate,
  PtyHandle,
} from '../src/lib/login-relay-handler';
import {
  LOGIN_MARKER_PATH,
  defaultIsLoggedIn,
  defaultMarkAuthenticated,
  makeNodePtySpawner,
  runLoginRelay,
} from '../src/lib/login-relay-handler';
import { FRAMEWORK } from '../src/lib/plugin-sync';
import { wipeSupersededCredentials } from '../src/skills/spellguard-reset';

// ── Git diff capture constants ────────────────────────────────────────────────

// 64 MB maxBuffer for `git show` diff capture — identical to
// GIT_BODY_MAX_BUFFER in commit-watcher.ts. Large merge commits
// and monorepo diffs can exceed Node's default 1 MB limit, causing ENOBUFS.
// Exporting so tests can verify the value is consistent with the project
// convention and assert against it directly.
export const GIT_DIFF_MAX_BUFFER = 64 * 1024 * 1024;

// ── Argument parsing ─────────────────────────────────────────────────────────

function parseArgs(argv: string[]): {
  agentId: string;
  configDir: string;
  cwd: string | null;
  instanceId: string;
  artifactId: string;
  scriptPath: string;
} {
  // argv = ['node', 'script', agentId, ...flags]
  const args = argv.slice(2);
  const agentId = args[0];
  if (!agentId) {
    process.stderr.write(
      'spellguard-credential-daemon: missing required argument <agentId>\n',
    );
    process.exit(1);
  }

  let configDir = defaultConfigDir();
  const configDirIdx = args.indexOf('--config-dir');
  if (configDirIdx !== -1 && args[configDirIdx + 1]) {
    configDir = args[configDirIdx + 1] as string;
  }

  // Optional. When present, the daemon hosts the commit watcher rooted at
  // this directory. session-start.ts always passes the user's process.cwd()
  // here; tests omit it to keep the daemon focused on the credential path.
  let cwd: string | null = null;
  const cwdIdx = args.indexOf('--cwd');
  if (cwdIdx !== -1 && args[cwdIdx + 1]) {
    cwd = args[cwdIdx + 1] as string;
  }
  const instanceIdIdx = args.indexOf('--instance-id');
  const instanceId =
    instanceIdIdx !== -1 && args[instanceIdIdx + 1]
      ? (args[instanceIdIdx + 1] as string)
      : randomUUID();
  const scriptPath = process.argv[1] ?? fileURLToPath(import.meta.url);
  const artifactIdIdx = args.indexOf('--artifact-id');
  const artifactId =
    artifactIdIdx !== -1 && args[artifactIdIdx + 1]
      ? (args[artifactIdIdx + 1] as string)
      : daemonArtifactId(scriptPath);
  return { agentId, configDir, cwd, instanceId, artifactId, scriptPath };
}

// ── PID / log file path helpers (exported for tests) ─────────────────────────

function agentsDir(configDir: string): string {
  return join(configDir, 'agents');
}

// ── REQ-C03: Codex login-relay gate (exported for unit tests) ────────────────

/**
 * Compute whether the Codex device-auth login relay should AUTO-START at boot.
 * Injectable deps so tests can control all inputs without touching the real
 * filesystem, process.env, or the `codex` CLI.
 *
 * Rules (ALL must be true):
 *   1. The managed boot path ENABLED the relay (`relayEnabled`). Only the
 *      managed systemd unit sets `SPELLGUARD_LOGIN_RELAY` (developer machines do
 *      not), so this gates the relay off entirely on an unmanaged box.
 *   2. The relay is in AUTO-START mode (`autoStart`). The managed unit chooses
 *      between two modes via the `SPELLGUARD_LOGIN_RELAY` VALUE:
 *        - `'1'`    → enabled + auto-start at boot (legacy behaviour).
 *        - `'wait'` → enabled but USER-INITIATED: the daemon wires the relay
 *                     (the `onLoginRestart` handler is always registered) but
 *                     does NOT spawn `codex login --device-auth` at boot. The
 *                     relay starts only when the operator clicks "Start login"
 *                     in the dashboard, which sends a `login_restart` down-frame.
 *      The codex box ships with `'wait'` so the one-time device code is minted
 *      WHILE the operator is present (it expires in ~15 min) instead of during
 *      the minutes-long provision while they are away.
 *   3. The box is NOT already logged in to Codex. Unlike Claude, Codex has no
 *      OAuth-token env var: success is the credential Codex writes to
 *      `~/.codex/auth.json`, detected via `codex login status`. The daemon runs
 *      that status check once at startup and passes the boolean here.
 *   4. The on-disk login-done sentinel (`~/.codex-login-done`) does NOT exist
 *      (the relay writes it on success — authoritative for daemon restarts,
 *      and cheaper than re-shelling `codex login status` every boot once login
 *      has already completed).
 *
 * Either signal of "already authorized" (the live status check OR the sentinel
 * file) suppresses the relay — we never re-login a box that is already logged
 * in. `autoStart` ONLY gates the boot-time auto-spawn; the operator-initiated
 * restart path is never gated on it (it is the whole point of `'wait'` mode).
 */
export function computeNeedsLoginRelay(opts: {
  relayEnabled: boolean;
  autoStart: boolean;
  alreadyLoggedIn: boolean;
  loginDoneFileExists: boolean;
}): boolean {
  return (
    opts.relayEnabled &&
    opts.autoStart &&
    !opts.alreadyLoggedIn &&
    !opts.loginDoneFileExists
  );
}

/**
 * REQ-C03 — Start (or restart) the in-box Codex device-auth login relay and
 * make a STARTUP failure observable to the dashboard.
 *
 * Why this exists (mirrors Claude's TC-005): relay startup has two awaited
 * side-effectful steps that can throw BEFORE `runLoginRelay`'s own
 * `finish(false, …)` path can fire a `failed` update —
 *   1. `makeNodePtySpawner()` — the dynamic `import('node-pty')` rejects when
 *      the native addon can't load for this Node/arch.
 *   2. the `codex login --device-auth` pty spawn inside `runLoginRelay`, which
 *      can throw synchronously if the binary is missing.
 * If either throws, `runLoginRelay`'s internal `sendUpdate({state:'failed'})`
 * never runs, so without this wrapper the only signal is a LOCAL log line and
 * the dashboard's Authorize-Codex card hangs forever on "waiting…".
 *
 * This wraps the whole startup in try/catch and, on failure, sends a
 * `login_relay_update{state:'failed', message}` UP the control channel via the
 * SAME `sendUpdate` callback the relay already uses for `url_ready` /
 * `authorized` BEFORE logging — so the DO persists `login_state='failed'` and
 * the dashboard shows the generic failed state + Restart action. Graceful-
 * degrade is preserved: the credential socket keeps working; only the relay is
 * degraded. Aborts (login_restart killed the old relay) are NOT surfaced as
 * failures — the new relay owns the dashboard state.
 *
 * Exported so a unit test can drive the failed-state report without spawning a
 * real pty or socket.
 *
 * @returns the relay result on success, or `null` when startup threw (the
 *          failure was already reported up-channel + logged).
 */
export async function startLoginRelay(deps: {
  makeSpawner: () => Promise<(cmd: string, args: string[]) => PtyHandle>;
  runRelay: (
    args: Parameters<typeof runLoginRelay>[0],
  ) => Promise<{ ok: boolean }>;
  sendUpdate: (update: LoginRelayUpdate) => void;
  markAuthenticated: () => void;
  isLoggedIn: () => Promise<boolean>;
  signal: AbortSignal;
  logFn: (msg: string) => void;
  /** Label distinguishing the initial start from a restart in log lines. */
  label?: string;
}): Promise<{ ok: boolean } | null> {
  const tag = deps.label ? ` (${deps.label})` : '';
  try {
    const spawnPty = await deps.makeSpawner();
    const result = await deps.runRelay({
      spawnPty,
      sendUpdate: deps.sendUpdate,
      markAuthenticated: deps.markAuthenticated,
      isLoggedIn: deps.isLoggedIn,
      signal: deps.signal,
    });
    deps.logFn(`login relay${tag} completed ok=${result.ok}`);
    return result;
  } catch (err: unknown) {
    const detail = (err as Error)?.message ?? String(err);
    if (!deps.signal.aborted) {
      try {
        deps.sendUpdate({
          state: 'failed',
          message: `login relay failed to start: ${detail}`,
        });
      } catch (sendErr) {
        deps.logFn(
          `login relay${tag} failed-state report could not be sent: ${
            (sendErr as Error)?.message ?? String(sendErr)
          }`,
        );
      }
    }
    deps.logFn(`login relay${tag} error: ${detail}`);
    return null;
  }
}

export function pidFilePath(configDir: string, agentId: string): string {
  return join(agentsDir(configDir), `${agentId}.pid`);
}

export function logFilePath(configDir: string, agentId: string): string {
  return join(agentsDir(configDir), `${agentId}.log`);
}

// ── PID helpers ───────────────────────────────────────────────────────────────

function readPidFileSync(path: string): number | null {
  if (!existsSync(path)) return null;
  try {
    const raw = readFileSync(path, 'utf-8').trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isFinite(pid) ? pid : null;
  } catch {
    return null;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ── Logging ──────────────────────────────────────────────────────────────────

let _logPath: string | null = null;

function log(msg: string): void {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  if (_logPath) {
    try {
      // Create/append with mode 0o600 so the log file is never
      // readable by other local users regardless of the process umask.
      appendFileSync(_logPath, line, { encoding: 'utf-8', mode: 0o600 });
    } catch {
      // silently ignore if log file is gone
    }
  } else {
    process.stderr.write(line);
  }
}

// ── Helpers extracted to keep main() under the complexity budget ──────────────

/**
 * Atomically claim the PID file using O_EXCL | O_CREAT (the 'wx' flag).
 * Only one concurrent process can win the open(); the loser sees EEXIST,
 * checks whether the winner is alive, and exits cleanly if so.
 *
 * Honest boolean contract — returns true when the slot is claimed,
 * false when it cannot be acquired (another live daemon holds it, or the
 * stale-retry also fails). The CALLER is responsible for acting on false
 * (e.g. logging "another instance running" and calling process.exit(0)).
 * This keeps exit policy out of the mechanism function and makes it
 * unit-testable.
 *
 * Non-EEXIST FS errors are re-thrown as unexpected failures.
 *
 * Exported so integration tests can drive the function directly without
 * spawning a subprocess.
 */
export function acquirePidSlot(
  pidPath: string,
  agentId: string,
  logFn: (msg: string) => void = log,
): boolean {
  let fd: number;
  try {
    // 'wx' = O_WRONLY | O_CREAT | O_EXCL — atomic, fails if file exists.
    // Pass mode 0o600 so the kernel creates the file with tight
    // permissions regardless of the process umask.
    fd = openSync(pidPath, 'wx', 0o600);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      // Another process raced us. Check if it's still alive.
      const existingPid = readPidFileSync(pidPath);
      if (existingPid !== null && isProcessAlive(existingPid)) {
        // Return false — caller decides to exit (keeps exit policy
        // out of this mechanism function so it is unit-testable).
        // No logFn here: the caller emits the single "another daemon instance
        // is already running; exiting" line so each false path produces exactly
        // ONE operator log line.
        return false;
      }
      // Stale PID file — unlink it and retry once.
      try {
        unlinkSync(pidPath);
      } catch {
        // ignore — another process may have cleaned it up between reads
      }
      // Second attempt: if this also fails we bail out to avoid a spin.
      try {
        // Mode 0o600 on the retry path as well.
        fd = openSync(pidPath, 'wx', 0o600);
      } catch {
        // Return false — caller exits 0 cleanly.
        // No logFn here: same single-log discipline as the live-held path.
        return false;
      }
    } else {
      throw err;
    }
  }

  // openSync with O_EXCL guarantees a freshly-created file here, so
  // there is no pre-existing file to tighten. The chmod overrides the process
  // umask: open(2) applies `mode & ~umask`, so a restrictive umask (e.g.
  // 0o177) would produce 0o400; chmodSync forces exactly 0o600 regardless.
  chmodSync(pidPath, 0o600);
  const pidStr = String(process.pid);
  writeSync(fd, pidStr, 0, 'utf-8');
  closeSync(fd);
  logFn(`daemon started (pid=${process.pid}, agentId=${agentId})`);
  return true;
}

/** Exit with code 1 after removing the PID file. */
function exitFailure(pidPath: string, msg: string): never {
  log(msg);
  try {
    unlinkSync(pidPath);
  } catch {
    /* ignore */
  }
  process.exit(1);
}

/** Read and validate the config. Calls exitFailure on any problem. */
function loadConfig(configPath: string, pidPath: string): SpellguardConfig {
  const readResult = readConfig(configPath);
  if (!readResult.config) {
    exitFailure(
      pidPath,
      `config not found or unreadable (reason=${readResult.reason ?? 'unknown'}); exiting`,
    );
  }
  const config = readResult.config;
  if (!config.agentSecret)
    exitFailure(
      pidPath,
      'config missing agentSecret; re-run /spellguard-setup to provision a new credential',
    );
  if (!config.agentId) exitFailure(pidPath, 'config missing agentId; exiting');
  return config;
}

// ── Git show diff capture ───────────────────────────────────────────

/**
 * Capture the unified diff for a single commit SHA via `git show`.
 *
 * Exported so tests can inject a mock `execGitShow` and assert the
 * ENOBUFS → warn + null behaviour without spawning a real git process.
 *
 * @param params.sha         - 40-char hex SHA of the commit to show.
 * @param params.gitRoot     - Absolute path to the git working tree.
 * @param params.logFn       - Operator-facing logger (daemon's `log()`).
 * @param params.execGitShow - Injectable executor; defaults to the real
 *                             `execFileSync('git', ['show', sha], ...)` call
 *                             with `maxBuffer: GIT_DIFF_MAX_BUFFER`.
 * @returns Parsed diff record, or `null` on any exec failure (ENOBUFS, non-
 *          zero exit, etc.) — caller should skip the diff and continue.
 */
export function captureGitShowDiff(params: {
  sha: string;
  gitRoot: string;
  logFn: (msg: string) => void;
  execGitShow?: (sha: string, gitRoot: string) => string;
}): ReturnType<typeof parseShowDiff> | null {
  const { sha, gitRoot, logFn } = params;
  const execGitShow =
    params.execGitShow ??
    ((s: string, root: string): string =>
      execFileSync('git', ['show', s], {
        cwd: root,
        encoding: 'utf8',
        // Explicit 64 MB maxBuffer — identical to GIT_BODY_MAX_BUFFER
        // in commit-watcher.ts. Without this the Node default of
        // 1 MB is used, and a large merge commit throws ENOBUFS which was
        // previously swallowed silently.
        maxBuffer: GIT_DIFF_MAX_BUFFER,
        stdio: ['ignore', 'pipe', 'ignore'],
      }));
  try {
    const out = execGitShow(sha, gitRoot);
    return parseShowDiff(out);
  } catch (err) {
    // Structured operator warning — visible in the daemon log file
    // (not silently dropped). Include the SHA for operator diagnosis.
    // Degrade gracefully: return null so the caller skips this diff but
    // continues processing; the daemon must not crash.
    logFn(`[daemon] git show failed for ${sha} (diff skipped): ${String(err)}`);
    return null;
  }
}

// ── Expiry watcher ──────────────────────────────────────────────────

/**
 * Collect the non-secret (scopedTokenId, expiresAt) entries the expiry watcher
 * should monitor. A present V5 current generation is authoritative (including
 * tombstone/unavailable states); only a truly absent V5 store falls back to the
 * Phase C keyed map or legacy single-slot config fields.
 */
function collectExpiryEntries(
  config: SpellguardConfig,
  configDir: string,
): Array<{ scopedTokenId: string; expiresAt: string }> {
  const activeV5 = readActiveGithubGrantExpiryEntries(
    configDir,
    config.agentId,
  );
  if (activeV5.state === 'unavailable') return [];
  if (activeV5.state === 'available') {
    return [
      ...new Map(
        activeV5.entries.map((entry) => [entry.scopedTokenId, entry]),
      ).values(),
    ];
  }

  const keyed = config.githubCredentials;
  if (keyed && Object.keys(keyed).length > 0) {
    const out: Array<{ scopedTokenId: string; expiresAt: string }> = [];
    for (const e of Object.values(keyed)) {
      if (e.revoked || !e.expiresAt || !e.scopedTokenId) continue;
      out.push({ scopedTokenId: e.scopedTokenId, expiresAt: e.expiresAt });
    }
    return out;
  }
  const { expiresAt, scopedTokenId } = config;
  return expiresAt && scopedTokenId ? [{ scopedTokenId, expiresAt }] : [];
}

/**
 * Check whether any persisted GitHub credential is near expiry and, if so,
 * trigger a proactive per-credential refresh via the agent-control client.
 *
 * Exported so unit tests can call it directly without waiting for the 60 s
 * `setInterval` to fire.
 *
 * Phase C: a machine may hold N GitHub credentials (one per org) in the
 * config's `githubCredentials` map. This iterates EVERY unrevoked entry and
 * fires one `requestRefresh` per near-expiry entry, each carrying that entry's
 * own `scopedTokenId` as `superseded_scoped_token_id` so the server refreshes
 * the right credential's lineage. In-flight is tracked PER scopedTokenId (a
 * `Set<string>`) so one slow refresh never blocks a sibling org's refresh and
 * a single token never has two refreshes outstanding. When the keyed map is
 * absent the legacy top-level `{expiresAt, scopedTokenId}` fields are used
 * (single-org back-compat).
 *
 * @param clientRef - The running AgentControlClient.
 * @param cfgPath   - Path to config.json on disk.
 * @param inFlight  - The set of scopedTokenIds with a refresh outstanding.
 * @param logFn     - Logger (defaults to the module-level `log` function).
 * @param shutdownFn - Graceful-shutdown hook, used only when the config carries
 *   no usable agent identity (nothing to recover). Optional for backwards
 *   compat with unit tests that don't construct the daemon's shutdown plumbing.
 * @returns true if at least one refresh was triggered, false otherwise.
 */
export const GITHUB_REISSUE_BACKOFF_INITIAL_MS = 60_000;
export const GITHUB_REISSUE_BACKOFF_MAX_MS = 30 * 60_000;

export interface GithubReissueRetryState {
  inFlight: boolean;
  nextAttemptAtMs: number;
  backoffMs: number;
}

export function makeGithubReissueRetryState(): GithubReissueRetryState {
  return {
    inFlight: false,
    nextAttemptAtMs: 0,
    backoffMs: GITHUB_REISSUE_BACKOFF_INITIAL_MS,
  };
}

export function resetGithubReissueRetryState(
  state: GithubReissueRetryState,
): void {
  state.inFlight = false;
  state.nextAttemptAtMs = 0;
  state.backoffMs = GITHUB_REISSUE_BACKOFF_INITIAL_MS;
}

/**
 * Commit a V5 GitHub grant generation before declaring reissue recovery.
 * `applyGithubGrantBundle` flips the helper-consumed `current` pointer first;
 * only a secret-bearing applied set may then clear the durable retry marker and
 * reset this process's retry budget.
 */
export async function handleGithubGrantBundle(
  frame: GithubGrantsBundleFrame,
  configDir: string,
  state: GithubReissueRetryState,
  deps: CredentialHandlerDeps,
): Promise<boolean> {
  await applyGithubGrantBundle(configDir, frame);

  // The V5 generation is the token authority, but Codex and gh consume two
  // framework-specific projections. Custom installs own those destinations;
  // managed boxes stand down because the Go box daemon owns global placement.
  const localConfig = deps.readConfigImpl();
  const managed = (deps.isManagedBox ?? isManagedBox)();
  if (localConfig.config && !managed) {
    installCodexCredentialHelper({
      gitAuthorName: localConfig.config.gitAuthorName,
      gitAuthorEmail: localConfig.config.gitAuthorEmail,
      ghConfigDir: deps.ghConfigDir,
      helperPath: deps.helperPath,
      sshRewriteRepo: deps.sshRewriteRepo,
      extraHosts: wiringExtraHosts(configDir),
    });
    const primary = frame.credentials.find((c) => c.provider === 'github');
    if (deps.ghConfigDir) {
      if (primary) {
        writeGhSessionConfig({
          dir: deps.ghConfigDir,
          token: primary.scoped_token,
        });
      } else {
        clearGhSessionConfig(deps.ghConfigDir);
      }
    }
  }
  if (!frame.credentials.some((credential) => credential.scoped_token)) {
    return false;
  }

  const configPath = join(configDir, 'config.json');
  const current = readConfig(configPath);
  if (current.config?.githubReissue?.pending) {
    writeConfig({ ...current.config, githubReissue: undefined }, configPath);
  }
  resetGithubReissueRetryState(state);
  return true;
}

/**
 * Ask for fresh GitHub issuance after a recoverable final revoke removed the
 * last local credential. The durable config marker is the source of truth;
 * this process-local state only budgets retries. A daemon restart therefore
 * retries immediately (which is how doctor --repair heals), then backs off
 * from one minute to a capped thirty minutes while the marker remains.
 */
export function checkGithubReissue(
  clientRef: AgentControlClient,
  cfgPath: string,
  state: GithubReissueRetryState,
  logFn: (msg: string) => void = log,
): boolean {
  const cur = readConfig(cfgPath);
  if (!cur.config?.githubReissue?.pending || cur.config.revoked) {
    resetGithubReissueRetryState(state);
    return false;
  }
  const now = Date.now();
  if (state.inFlight || now < state.nextAttemptAtMs) return false;

  const retryDelay = state.backoffMs;
  state.inFlight = true;
  state.nextAttemptAtMs = now + retryDelay;
  state.backoffMs = Math.min(retryDelay * 2, GITHUB_REISSUE_BACKOFF_MAX_MS);
  logFn(
    `requesting fresh GitHub credential issuance (next retry in ${Math.round(retryDelay / 1000)}s)`,
  );
  void clientRef
    .requestRefresh({ reason: 'manual', provider: 'github' })
    .catch((err: unknown) => {
      if (err instanceof Error && err.message !== 'client_closed') {
        logFn(`GitHub credential issuance request failed: ${err.message}`);
      }
    })
    .finally(() => {
      state.inFlight = false;
    });
  return true;
}

export function checkExpiryAndRefresh(
  clientRef: AgentControlClient,
  cfgPath: string,
  inFlight: Set<string>,
  logFn: (msg: string) => void = log,
  shutdownFn?: () => void,
  githubReissueState: GithubReissueRetryState = makeGithubReissueRetryState(),
): boolean {
  const cur = readConfig(cfgPath);
  if (!cur.config) return false;
  // A whole-config revoke will never refresh — the server rejects
  // requestRefresh with credential_revoked. Skip the refresh so the daemon
  // doesn't re-fire every 60 s and block the refresh chain on the resulting
  // error frame's 30 s timeout.
  //
  // The daemon does NOT exit here while a usable agent identity remains.
  // `revoked` now only comes from a 4401 (`handleAuthFailedClose`) or from a
  // config latched by an older build, and exiting on it was the last step of a
  // permanent brick: the daemon killed itself on boot, so the machine could
  // never receive the replacement credential the backend had already minted. A
  // genuinely disowned agent is still reaped — its reconnect is rejected 4401
  // and `onFatalClose` exits nonzero. Staying connected is what lets an agent
  // upgraded out of that state heal itself.
  if (cur.config.revoked) {
    if (!cur.config.agentId || !cur.config.agentSecret) {
      logFn('credential is revoked and no agent identity remains; exiting');
      if (shutdownFn) {
        shutdownFn();
        return false;
      }
      process.exit(0);
    }
    logFn(
      'credential is revoked; skipping refresh and staying connected for a replacement credential',
    );
    return false;
  }

  // Reread the authoritative V5 current generation on every tick. A valid V5
  // set shadows legacy config; truly pre-V5 installs retain the keyed/scalar
  // fallback inside collectExpiryEntries.
  const entries = collectExpiryEntries(cur.config, dirname(cfgPath));

  const nearExpiryMs = 10 * 60 * 1000; // 10 minutes — matches near_expiry threshold
  let triggeredAny = checkGithubReissue(
    clientRef,
    cfgPath,
    githubReissueState,
    logFn,
  );
  for (const entry of entries) {
    // One refresh per token at a time (per-credential in-flight guard).
    if (inFlight.has(entry.scopedTokenId)) continue;
    const msUntilExpiry = new Date(entry.expiresAt).getTime() - Date.now();
    if (msUntilExpiry >= nearExpiryMs) continue;

    inFlight.add(entry.scopedTokenId);
    triggeredAny = true;
    void clientRef
      .requestRefresh({
        reason: 'expiry',
        provider: 'github',
        superseded_scoped_token_id: entry.scopedTokenId,
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.message !== 'client_closed') {
          logFn(`expiry refresh failed: ${(err as Error).message}`);
        }
      })
      .finally(() => {
        inFlight.delete(entry.scopedTokenId);
      });
  }
  return triggeredAny;
}

/**
 * R2-10 (FIX 1) — the steady-state SECRET-mode agent-control connect credentials
 * for THIS plugin's daemon. Threads the plugin's OWN `framework` slug
 * (`FRAMEWORK`, the wire/DB slug — same value plugin-sync + the bootstrap frame
 * send) so the control plane's lobby forwards it into the DO's per-connection
 * `ChannelIdentity` and attributes every `login_relay_update` sent over this
 * connection to the box's matching per-framework `frameworks_installed` row.
 * Without it, on a multi-framework box (`claude_code`+`codex`)
 * `resolveAttributedFramework` returns null → the per-framework login columns are
 * never written → the box never reaches ready. The `framework` rides the URL
 * query (a non-secret discriminator); the `login_relay_update` FRAME shape is
 * UNCHANGED. Exported so the daemon's REAL accessor is unit-testable.
 */
export function buildSecretModeCredentials(cfg: {
  agentId: string;
  agentSecret: string;
}): {
  mode: 'secret';
  agentId: string;
  agentSecret: string;
  framework: string;
} {
  return {
    mode: 'secret',
    agentId: cfg.agentId,
    agentSecret: cfg.agentSecret,
    framework: FRAMEWORK,
  };
}

export function credentialState(
  config: SpellguardConfig,
  configDir: string,
): DaemonCredentialState {
  if (config.revoked) return 'revoked';
  // Use the same authority as renewal: V5, then the keyed store, then legacy.
  // A stale legacy slot must not override an active generation or tombstone.
  const entries = collectExpiryEntries(config, configDir);
  if (entries.length === 0) return 'missing';
  const now = Date.now();
  const expiries = entries.map((entry) => Date.parse(entry.expiresAt));
  if (expiries.some((expiry) => !Number.isFinite(expiry) || expiry <= now))
    return 'expired';
  if (expiries.some((expiry) => expiry - now <= 10 * 60_000))
    return 'near_expiry';
  return 'valid';
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const { agentId, configDir, cwd, instanceId, artifactId, scriptPath } =
    parseArgs(process.argv);

  mkdirSync(agentsDir(configDir), { recursive: true });
  const pidPath = pidFilePath(configDir, agentId);
  _logPath = logFilePath(configDir, agentId);

  // Ensure the log file exists at mode 0o600 before the first write.
  // writeFileSync with flag 'a' (append/create) + mode 0o600 creates the file
  // if absent.  chmodSync tightens a pre-existing file that was created with a
  // looser umask by an older daemon build.
  writeFileSync(_logPath, '', { flag: 'a', mode: 0o600 });
  chmodSync(_logPath, 0o600);

  // acquirePidSlot returns a genuine boolean. The CALLER (here)
  // owns the exit policy — keeping process.exit(0) out of the mechanism
  // function so it is unit-testable and the contract is honest.
  if (!acquirePidSlot(pidPath, agentId)) {
    log('another daemon instance is already running; exiting');
    process.exit(0);
  }

  const configPath = join(configDir, 'config.json');
  const config = loadConfig(configPath, pidPath);
  const managedBox = isManagedBox();
  const health = startDaemonHealthReporter({
    agentId,
    configDir,
    scriptPath,
    artifactId,
    instanceId,
    credentialState: credentialState(config, configDir),
  });

  // PR #338 review R2-008: regenerate the git-tokens companion from the
  // persisted config on boot only when the companion is missing. The helper
  // artifact is the first half of writeConfig's two-file rotation commit: an
  // existing file may already contain the new token while config.json still
  // has the old one. Rewriting it from config here would undo that helper-first
  // commit, resurrect a removed owner, and serve the old token. An existing
  // empty file is equally authoritative (identity-only / revoked state).
  try {
    writeGitTokensFile(config, configDir, { onlyIfMissing: true });
  } catch (err) {
    log(`startup git-tokens regeneration failed: ${String(err)}`);
  }

  // Rebuild gh's custom-install projection from the authoritative V5
  // generation. Only an absent V5 authority permits legacy V4 fallback; a
  // malformed or wrong-agent generation clears the projection fail-closed.
  // Managed boxes stand down because the Go daemon owns global placement.
  const ghConfigDir = ghConfigDirPath(configDir, agentId);
  if (!managedBox) {
    try {
      const activeV5 = readActiveGithubGrantPrimaryToken(configDir, agentId);
      const token =
        activeV5.state === 'available'
          ? activeV5.token
          : activeV5.state === 'absent'
            ? config.scopedToken
            : null;
      if (token) {
        writeGhSessionConfig({ dir: ghConfigDir, token });
      } else {
        clearGhSessionConfig(ghConfigDir);
      }
    } catch (err) {
      log(`startup gh hosts.yml regeneration failed: ${String(err)}`);
    }
  }

  // CLAUDE_ENV_FILE is inherited from the hook's environment. If absent,
  // credential env-file updates are skipped (the socket remains useful for
  // seq-cursor persistence and revocation marking).
  const envFilePath = process.env.CLAUDE_ENV_FILE ?? '';
  if (!envFilePath) {
    log('CLAUDE_ENV_FILE not set; credential env-file updates will be skipped');
  }

  const readCfg = () => readConfig(configPath);
  const writeCfg = (cfg: Parameters<typeof writeConfig>[0]) =>
    writeConfig(cfg, configPath);

  // Consecutive WebSocket upgrade-time auth rejections (leg-B backstop).
  let handshakeAuthRejections = 0;

  // Resolve the repo identity ONCE from the daemon's working tree so token
  // rotation regenerates the full SSH->HTTPS rule set (rules 1-4) in this
  // session's config.toml block — not just the host-level rules 1/2. The daemon
  // is single-cwd-per-agent (see header), so its `cwd` is the repo it serves.
  const sshRewriteRepo = cwd ? resolveSshRewriteRepo(cwd) : undefined;

  const handlerDeps = {
    envFilePath,
    writeConfigImpl: writeCfg,
    markConfigRevokedImpl: () => markConfigRevoked(configPath),
    markConfigSuspendedImpl: () => markConfigSuspended(configPath),
    readConfigImpl: readCfg,
    ghConfigDir,
    configDir,
    helperPath: ensureStableHelper(configDir),
    sshRewriteRepo,
  };

  const onSeqAdvanced = (seq: string): void => {
    const cur = readCfg();
    if (cur.config) writeCfg({ ...cur.config, lastServerSeq: seq });
  };

  // Persist the cached known_credentials projection on every change
  // so a daemon restart sends a real Resume frame instead of [] (which trips
  // server-side divergence detection and silently rotates credentials).
  const onKnownCredentialsChanged = (
    known: Array<{ provider: string; scoped_token_id: string }>,
  ): void => {
    const cur = readCfg();
    if (cur.config) writeCfg({ ...cur.config, knownCredentials: known });
  };

  // Per-credential in-flight guard (Phase C): tracks the scopedTokenIds with
  // an expiry refresh outstanding so the same token never has two refreshes
  // queued, while distinct orgs refresh independently. The client's
  // #refreshChain still serializes the actual socket sends.
  const expiryInFlight = new Set<string>();
  const githubReissueState = makeGithubReissueRetryState();

  // Forward-declare so the AgentControlClient onCredentialRevoked
  // closure can reference `shutdown` defined below (after the client +
  // expiryInterval are constructed).
  let shutdown: () => void = () => process.exit(0);

  // ── REQ-C03: Codex device-auth login-relay gate ────────────────────────────
  //
  // Start the relay ONLY when the managed boot path enabled it AND the box is
  // not already authenticated. Two independent "already authorized" signals
  // suppress it so a daemon restart never re-logs-in:
  //
  //   1. `~/.codex-login-done` sentinel file — written by the relay handler
  //      (defaultMarkAuthenticated) on success. Authoritative + cheap on restart.
  //   2. A live `codex login status` check (defaultIsLoggedIn). Catches the case
  //      where Codex is logged in (auth.json present) but the sentinel was never
  //      written (e.g. login completed out-of-band, or the box image shipped
  //      already-authed).
  //
  // Gated additionally on SPELLGUARD_LOGIN_RELAY (only the managed systemd unit
  // sets it) so the relay never runs on a developer machine or ordinary restart.
  // The VALUE selects the start mode (REQ-C03 user-initiated change):
  //   - '1'    → relay enabled + AUTO-START at boot (legacy behaviour).
  //   - 'wait' → relay enabled but USER-INITIATED: wire the relay handlers but
  //              do NOT spawn `codex login --device-auth` at boot; wait for the
  //              operator's "Start login" (a `login_restart` down-frame). The
  //              codex box ships 'wait' so the ~15-min device code is minted
  //              while the operator is present, not during the away-from-keyboard
  //              provision. The `onLoginRestart` handler is wired regardless.
  const loginRelayEnv = process.env.SPELLGUARD_LOGIN_RELAY;
  const loginRelayEnabled = loginRelayEnv === '1' || loginRelayEnv === 'wait';
  const loginRelayAutoStart = loginRelayEnv === '1';
  const loginDoneFileExists = existsSync(LOGIN_MARKER_PATH);
  // Avoid shelling `codex login status` when the relay won't auto-start or the
  // sentinel already proves login — only run the (slower) live check when it can
  // actually change the gate's outcome (i.e. only on the auto-start path).
  const alreadyLoggedIn =
    loginRelayEnabled && loginRelayAutoStart && !loginDoneFileExists
      ? await defaultIsLoggedIn()
      : false;
  const needsLoginRelay = computeNeedsLoginRelay({
    relayEnabled: loginRelayEnabled,
    autoStart: loginRelayAutoStart,
    alreadyLoggedIn,
    loginDoneFileExists,
  });

  // AbortController for the currently in-flight login relay. Replaced on each
  // login_restart so the old relay's pty is killed before the new one starts —
  // prevents two concurrent `codex login --device-auth` ptys running at once.
  let relayAbortController: AbortController | null = null;

  const client = new AgentControlClient({
    apiBaseUrl: config.spellguardBaseUrl,
    agentId: config.agentId,
    // Phase C: this plugin can hold one GitHub credential per GitHub org
    // simultaneously (org-keyed store + git-tokens routing + per-credential
    // daemon refresh), so it advertises the github_multi_org capability. The
    // server relaxes Phase B's single-org-per-agent restriction only for
    // capable agents.
    capabilities: [
      'github_multi_org',
      'github_grant_bundle_v1',
      'gitlab_grant_bundle_v1',
    ],
    initialLastServerSeq: config.lastServerSeq,
    // Replay the cached projection so the first Resume after restart
    // matches the server's live row set and divergence detection stays quiet.
    initialKnownCredentials: config.knownCredentials,
    // R2-10: the accessor threads THIS daemon's own `framework` onto the
    // secret-mode connect (see buildSecretModeCredentials) so per-framework
    // login attribution works on a multi-framework box.
    credentials: () => buildSecretModeCredentials(config),
    onCredentialDelivered: (frame) => {
      if (handleCredentialUpdate(frame, handlerDeps)) {
        resetGithubReissueRetryState(githubReissueState);
        const current = readCfg();
        if (current.config)
          health.setCredentialState(credentialState(current.config, configDir));
      }
    },
    onCredentialRotated: (frame) => {
      if (handleCredentialUpdate(frame, handlerDeps)) {
        resetGithubReissueRetryState(githubReissueState);
        const current = readCfg();
        if (current.config)
          health.setCredentialState(credentialState(current.config, configDir));
      }
    },
    onGithubGrantsBundle: async (frame) => {
      await handleGithubGrantBundle(
        frame,
        configDir,
        githubReissueState,
        handlerDeps,
      );
      const current = readCfg();
      if (current.config)
        health.setCredentialState(credentialState(current.config, configDir));
    },
    onCredentialRevoked: (frame) => {
      // Credential revocation removes token material immediately but does not
      // revoke the agent-control identity. Stay connected even when it was the
      // final GitHub credential so replay reconciliation can deliver a
      // different-ID replacement. Fatal agent auth failures still shut down.
      const recoverable = handleCredentialRevoked(frame, handlerDeps);
      const current = readCfg();
      if (current.config)
        health.setCredentialState(credentialState(current.config, configDir));
      log(
        recoverable
          ? 'credential_revoked handled; daemon staying alive for sibling or replacement credentials'
          : 'credential_revoked arrived without readable local config; daemon remains connected',
      );
    },
    onCredentialRevokeSettled: () => {
      checkGithubReissue(client, configPath, githubReissueState, log);
    },
    // Persist config_updated descriptors to the local config-store.
    onConfigUpdated: (frame) => handleConfigUpdate(frame, handlerDeps),
    // REQ-C03 (FIND-DA28 analog) — on every (re)connect, RE-ASSERT the terminal
    // login state when the box is already authenticated. The relay's one-shot
    // login_relay_update{authorized} is fire-and-forget; if the channel was
    // mid-churn at login completion the update is silently dropped and — because
    // `authorized` is terminal — nothing ever re-sends it, so the dashboard
    // sticks on "Authorize Codex" even though the box is authenticated. The
    // login-done sentinel on disk == login succeeded, so re-send `authorized`
    // (idempotent: the DO just re-persists it) to heal a dropped update AND to
    // reflect the authed state after a daemon restart (where the relay does not
    // re-run, per the needsLoginRelay gate). No sentinel → no-op (a real login
    // still pending must not be reported authorized).
    onConnect: () => {
      health.setTransport('connected');
      checkGithubReissue(client, configPath, githubReissueState, log);
      // No sentinel == a real login is still pending; must NOT report authorized.
      if (!existsSync(LOGIN_MARKER_PATH)) return;
      // Settle before sending: onConnect fires on the raw socket 'open', which
      // can arrive BEFORE the DO has finished storing this connection's channel
      // identity. A login_relay_update sent in that window is rejected by the DO
      // (Ack{agent_unknown}) and never persists. A short delay lets the identity
      // settle; re-check the sentinel is still present before sending.
      setTimeout(() => {
        if (existsSync(LOGIN_MARKER_PATH)) {
          client.sendLoginRelayUpdate({ state: 'authorized' });
        }
      }, 2500);
    },
    onSeqAdvanced: (seq) => {
      // Any applied frame proves the channel authenticated — reset the
      // upgrade-rejection counter (see onError below).
      handshakeAuthRejections = 0;
      return onSeqAdvanced(seq);
    },
    onKnownCredentialsChanged,
    onFatalClose: (code, reason) => {
      // 4401 = server no longer recognizes this agent (deleted/revoked).
      // Persist that locally before exiting so setup + session-start see it
      // (I12 — the offline counterpart of the credential_revoked push).
      handleAuthFailedClose(code, handlerDeps);
      exitFailure(
        pidPath,
        `fatal close: code=${code} reason=${reason}; exiting`,
      );
    },
    // P2-T6 (FR-10/NR-3/D11): the server superseded this agent's secret with a
    // 4409 close — a DELIBERATE move (attached on another machine) or reassign.
    // This is the SOLE trigger for the local self-wipe; the shared client
    // dispatches it ONLY on 4409 and never alongside onFatalClose, so a generic
    // auth/transient failure can never reach this path (guardrail confirmed in
    // packages/agent-control/src/client.ts close handler). Clear THIS agent's
    // on-disk credentials and persist the cause-specific message so the next
    // SessionStart re-surfaces it (the wipe runs in the background daemon with
    // no interactive session open). Then shut the daemon down cleanly — the
    // client has already closed the socket.
    // #1348: the agent is quarantined. Drop what this daemon placed and keep
    // running: the client keeps the identity and reconnects on its suspended
    // backoff, and the reconnect a release lets through resumes normally.
    onSuspended: ({ reason, retryInMs }) => {
      log(
        `agent suspended (reason=${reason}); credentials dropped, retrying in ${Math.round(retryInMs / 1000)}s`,
      );
      handleSuspended(handlerDeps);
    },
    onCredentialSuperseded: (cause) => {
      log(`credential superseded (cause=${cause}); wiping local credentials`);
      try {
        wipeSupersededCredentials({
          cause,
          configPath,
          envFilePath,
          ghConfigDir,
          helperPath: handlerDeps.helperPath,
        });
      } catch (err) {
        log(`self-wipe failed: ${(err as Error)?.message ?? String(err)}`);
      }
      shutdown();
    },
    onInfo: (message) => {
      // Expected protocol events (e.g. redacted hibernation replay) — not
      // errors (plan Task 2.3 Fix 3).
      log(`info: ${message}`);
    },
    // REQ-C03: re-run the Codex device-auth relay on explicit operator request.
    //
    // This handler is ALWAYS registered — NOT gated on `needsLoginRelay`. Only
    // the INITIAL auto-start of the relay (below) is gated; handler registration
    // is not, so a "Restart login" click works even when the box was already
    // logged in (the operator wants a fresh login). A fresh device code is
    // minted (the 15-min code can expire). NOTE (vs Claude): Codex consumes
    // NOTHING back down the channel — there is deliberately NO `onLoginCode`
    // handler (the box polls OpenAI itself).
    onLoginRestart: () => {
      log('login_restart received — re-running Codex device-auth login relay');
      // Abort the currently in-flight relay (if any) so its pty is killed before
      // we start a new one. Without this, two concurrent `codex login
      // --device-auth` ptys run until the old one times out.
      if (relayAbortController) {
        relayAbortController.abort();
      }
      relayAbortController = new AbortController();
      const signal = relayAbortController.signal;
      // Route the restart through startLoginRelay so a startup failure (node-pty
      // load error / `codex login` can't spawn) is reported UP the channel as
      // login_relay_update{state:'failed'} — not just logged locally.
      void startLoginRelay({
        makeSpawner: makeNodePtySpawner,
        runRelay: runLoginRelay,
        sendUpdate: (update) => client.sendLoginRelayUpdate(update),
        markAuthenticated: defaultMarkAuthenticated,
        isLoggedIn: defaultIsLoggedIn,
        signal,
        logFn: log,
        label: 'restart',
      });
    },
    onError: (err) => {
      health.setTransport('error', err.message);
      log(`error: ${err.message}`);
      // Leg-B finding (2026-06-11 deployed acceptance): a DELETED agent's
      // reconnect is rejected by the HTTP lobby with a plain 401 BEFORE the
      // WebSocket upgrades — no 4401 close frame ever arrives, so
      // onFatalClose can't fire and the daemon retried the handshake
      // forever without marking the config revoked. Three consecutive
      // upgrade-time auth rejections (without a single applied frame in
      // between) = the server does not know us anymore; rotation-grace
      // windows never produce that pattern.
      if (isHandshakeAuthRejection(err)) {
        handshakeAuthRejections++;
        if (handshakeAuthRejections >= 3) {
          handleAuthFailedClose(4401, handlerDeps);
          exitFailure(
            pidPath,
            `websocket upgrade rejected with auth error ${handshakeAuthRejections}x; treating as deleted/revoked agent and exiting`,
          );
        }
      } else {
        handshakeAuthRejections = 0;
      }
    },
  });

  const expiryInterval = setInterval(() => {
    const current = readCfg();
    if (current.config) {
      health.setCredentialState(credentialState(current.config, configDir));
    }
    checkExpiryAndRefresh(
      client,
      configPath,
      expiryInFlight,
      log,
      shutdown,
      githubReissueState,
    );
  }, 60_000);

  // Host the long-running commit watcher in the daemon so it survives the
  // hook process exit. The watcher tails .git/logs/HEAD via fs.watch with
  // `persistent: true`; hosting it in the hook process instead would die
  // seconds after session-start returned and silently drop every subsequent
  // commit. Failure is non-fatal — credential management must continue
  // regardless.
  let commitWatcherStop: (() => Promise<void>) | undefined;
  if (cwd) {
    commitWatcherStop = await maybeStartCommitWatcher({
      cwd,
      agentId: config.agentId,
      agentSecret: config.agentSecret,
      baseUrl: config.spellguardBaseUrl,
      configDir,
      log,
    });
  }

  // Graceful shutdown helper used by signals AND by the
  // checkExpiryAndRefresh / onCredentialRevoked paths. Unlinks PID file,
  // closes the WebSocket, clears the interval — replaces the prior bare
  // process.exit(0) which leaked the PID file and skipped client cleanup.
  let shutdownInProgress = false;
  shutdown = () => {
    if (shutdownInProgress) return;
    shutdownInProgress = true;
    log('shutting down');
    clearInterval(expiryInterval);
    if (commitWatcherStop) {
      // Best-effort: the watcher's stop() is async but we don't await
      // because shutdown() must remain synchronous (it's a SIGTERM
      // handler). Floating promise; errors are logged.
      commitWatcherStop().catch((err: unknown) => {
        log(
          `commit watcher stop failed: ${(err as Error)?.message ?? String(err)}`,
        );
      });
    }
    client.close();
    health.close();
    try {
      unlinkSync(pidPath);
    } catch {
      /* ignore */
    }
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  client.start();
  health.markReady();

  // REQ-C03: start the Codex device-auth login relay when gated. The relay
  // drives `codex login --device-auth` in a pty, streams the device URL + the
  // one-time code UP the channel, then waits for the codex process to exit and
  // confirms with `codex login status` (the box polls OpenAI itself — nothing
  // comes back down). Non-fatal: if the relay fails, the daemon continues
  // serving the credential socket normally.
  if (needsLoginRelay) {
    log(
      'starting Codex device-auth login relay (SPELLGUARD_LOGIN_RELAY=1, not logged in, no sentinel)',
    );
    // Track the initial relay's controller so a login_restart can abort it.
    relayAbortController = new AbortController();
    const initialSignal = relayAbortController.signal;
    // startLoginRelay wraps the spawner+relay startup in try/catch and, on
    // failure, sends login_relay_update{state:'failed'} UP the channel (same
    // path as url_ready/authorized) BEFORE logging — so the dashboard shows the
    // failed state + Restart action instead of hanging on "waiting…". Graceful
    // degrade is preserved: the credential socket keeps serving regardless.
    void startLoginRelay({
      makeSpawner: makeNodePtySpawner,
      runRelay: runLoginRelay,
      sendUpdate: (update) => client.sendLoginRelayUpdate(update),
      markAuthenticated: defaultMarkAuthenticated,
      isLoggedIn: defaultIsLoggedIn,
      signal: initialSignal,
      logFn: log,
    });
  } else if (loginRelayEnabled && !loginRelayAutoStart) {
    // 'wait' mode (REQ-C03 user-initiated): the relay is wired but does NOT
    // auto-start. It boots "login-ready" and waits for the operator's "Start
    // login" click (a login_restart down-frame → onLoginRestart). The dashboard
    // card shows a Start button while login_state is still null.
    log(
      'login relay ready (SPELLGUARD_LOGIN_RELAY=wait) — not auto-started; waiting for the operator to start login',
    );
  } else if (loginRelayEnabled) {
    log('login relay skipped — Codex already logged in (sentinel or status)');
  }

  // Run an immediate expiry check in case the daemon restarted near expiry.
  checkExpiryAndRefresh(
    client,
    configPath,
    expiryInFlight,
    log,
    shutdown,
    githubReissueState,
  );
  // The event loop stays alive while the WebSocket is open.
}

// ── Commit watcher helper (relocated from session-start.ts) ──────────────────

/**
 * Start the commit watcher for `cwd`, returning a stop function or
 * `undefined` if the watcher could not be started (not a git repo, no
 * remote.origin.url, env-var disabled, or the watcher threw at startup).
 * All failure modes are logged at `info` and treated as non-fatal — the
 * daemon must continue serving the credential socket regardless of the
 * watcher's state.
 *
 * Pre-2026-05-15 this lived in `session-start.ts`. The hook process exited
 * within seconds of returning from `runSessionStart` and the watcher's
 * `fs.watch({ persistent: true })` died with it, silently dropping every
 * commit observation. Hosting the watcher in the daemon (which already
 * runs `client.start()`'s persistent WebSocket and outlives the hook)
 * keeps the watcher alive for the full Claude Code session.
 */
async function maybeStartCommitWatcher(args: {
  cwd: string;
  agentId: string;
  agentSecret: string;
  baseUrl: string;
  /** The plugin's config directory: the report key lives there (#2279). */
  configDir: string;
  log: (msg: string) => void;
}): Promise<(() => Promise<void>) | undefined> {
  if (process.env.SPELLGUARD_COMMIT_OBSERVATIONS === '0') return undefined;

  // Resolve remote.origin.url. Non-git cwd (or no remote) → silently skip.
  let remoteUrl: string;
  try {
    remoteUrl = execSync('git config --get remote.origin.url', {
      cwd: args.cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
    if (!remoteUrl) return undefined;
  } catch {
    return undefined;
  }

  // Resolve the git toplevel and use it as the canonical key root
  // (same rationale as the PostToolUse hook — the edit-store keys are
  // `relative(workingDir, file)` and must align with `git show <sha>`
  // output, which emits paths relative to the repo root).
  const gitRoot = resolveGitRoot(args.cwd);

  // Warn when `core.logAllRefUpdates` is explicitly false. The
  // watcher tails `.git/logs/HEAD`, which only exists when this config
  // is true (the default). Non-fatal — surface a one-line notice so the
  // operator can choose to re-enable.
  const probe = checkLogAllRefUpdates(args.cwd);
  if (probe.shouldWarn) {
    args.log(
      'commit watcher depends on `core.logAllRefUpdates=true` ' +
        '(currently disabled in this repo). Commit observations may be ' +
        'lost until the config is restored: ' +
        '`git config core.logAllRefUpdates true`.',
    );
  }

  // Per-process session_id (best-effort attribution grouping). The server
  // doesn't require it to be globally unique.
  const sessionId = randomUUID();

  try {
    const stop = await startCommitWatcher({
      workingDir: gitRoot,
      onCommit: async (event) => {
        const store = openEditStore({
          rootDir: join(homedir(), '.spellguard'),
        });
        try {
          await emitCommitObservation({
            store,
            diffProvider: async (sha: string) => {
              // Delegate to captureGitShowDiff which sets an
              // explicit 64 MB maxBuffer and emits a structured operator
              // warning on ENOBUFS / any failure. On failure it returns
              // null; we normalise that to {} (empty diff) so the emitter
              // still records the commit metadata without file attribution.
              return (
                captureGitShowDiff({ sha, gitRoot, logFn: args.log }) ?? {}
              );
            },
            fetch,
            apiBase: args.baseUrl,
            agentId: args.agentId,
            agentSecret: args.agentSecret,
            workingDir: gitRoot,
            remoteUrl,
            commitEvent: event,
            sessionContext: { sessionId, agentId: args.agentId },
            plugin: 'codex',
            configDir: args.configDir,
            reportProfile: AGENT_REPORT_PROFILE,
            // #2275: the watcher runs outside every session, so it knows no
            // request and says so.
            request: { context: 'watcher', taskId: null },
          });
        } finally {
          store.close();
        }
      },
    });
    return stop;
  } catch (err) {
    args.log(
      `commit watcher not started (${(err as Error)?.message ?? 'unknown'}).`,
    );
    return undefined;
  }
}

// Only run main() when this file is the process entry point, not when imported
// as a module (e.g. by unit tests that only import the exported path helpers).
// ESM equivalent of the CJS `require.main === module` guard.
import { fileURLToPath } from 'node:url';

const _thisFile = fileURLToPath(import.meta.url);
// process.argv[1] is the entry-point path Node was given; normalize both sides.
const _entryPoint = process.argv[1] ?? '';
const _isEntryPoint =
  _entryPoint !== '' &&
  (_thisFile === _entryPoint ||
    _thisFile.endsWith(_entryPoint.replace(/\\/g, '/')));

if (_isEntryPoint) {
  main().catch((err: unknown) => {
    process.stderr.write(
      `spellguard-credential-daemon: unhandled error: ${String(err)}\n`,
    );
    process.exit(1);
  });
}
