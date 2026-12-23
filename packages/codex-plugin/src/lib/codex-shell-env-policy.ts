// SPDX-License-Identifier: Apache-2.0

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  type RepoIdentity,
  extraHostHelperEntries,
  isSshRewriteEnabled,
  sshRewriteEntries,
} from '@spellguard/coding-agent-core/lib/git-insteadof-rules';
import { parse, stringify } from 'smol-toml';

/**
 * Codex credential injection via `~/.codex/config.toml`
 * `[shell_environment_policy]` — the Codex analogue of Claude Code's
 * `CLAUDE_ENV_FILE`.
 *
 * Codex applies `shell_environment_policy.set` as an additive env map to every
 * command it spawns, so the SAME `GIT_CONFIG_*`→helper slots the Claude Code
 * env-file writes (see `claude-code-plugin/src/lib/env-file-writer.ts`) drive
 * git's credential resolution here too — but scoped to Codex. This REPLACES the
 * old `git config --global` mutation, which clobbered the user's machine-global
 * `~/.gitconfig` and bricked plain-shell git after a revoke (2026-06-15 leak).
 *
 * Design invariants:
 *   - NEVER touches `~/.gitconfig` or `~/.config/gh`. The only file written is
 *     `<codexHome>/config.toml`, which is Codex-scoped.
 *   - `inherit = "core"` so a stray parent `GIT_CONFIG_COUNT` (e.g. from a
 *     nested Claude Code session) can't bleed into our slot mapping.
 *   - Rotation-safe by indirection: the env values are STATIC (helper path, gh
 *     config-dir path). The rotating token lives in `config.json` (the helper
 *     reads it live) and in the gh session `hosts.yml` (the daemon rewrites it;
 *     gh re-reads per call). No token is ever baked into config.toml.
 *   - Surgical merge: the user's unrelated config.toml keys, tables, and `set`
 *     vars are preserved. Only the keys we manage are added/removed.
 *
 * Tradeoff: a full smol-toml parse/stringify round-trip does NOT preserve
 * comments. We accept this — a hand-rolled sentinel block would risk emitting a
 * SECOND `[shell_environment_policy]` table (a duplicate-table TOML error that
 * would break Codex) when the user already has one. Correct merge > comments.
 */

const MANAGED_GIT_SLOT_KEY = /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/;

/** Every env-var name Spellguard manages inside `shell_environment_policy.set`.
 * Matching any `GIT_CONFIG_KEY_<n>` / `GIT_CONFIG_VALUE_<n>` keeps re-install
 * and clear idempotent regardless of how many extra grant hosts were wired
 * previously (or whether an older plugin left slot 12 behind). */
function isManagedSetKey(key: string): boolean {
  return (
    key === 'GIT_CONFIG_COUNT' ||
    key === 'GH_CONFIG_DIR' ||
    key === 'GH_TOKEN' ||
    key === 'GITHUB_TOKEN' ||
    MANAGED_GIT_SLOT_KEY.test(key)
  );
}

function omitManagedSetKeys(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj).filter(([k]) => !isManagedSetKey(k)),
  );
}

function configTomlPath(codexHome?: string): string {
  const home = codexHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
  return join(home, 'config.toml');
}

/** Return a shallow copy of `obj` with `keys` removed (avoids the `delete`
 * operator, which biome flags for the object-shape deopt). */
function omit(
  obj: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const drop = new Set(keys);
  return Object.fromEntries(Object.entries(obj).filter(([k]) => !drop.has(k)));
}

/**
 * Build the ordered `GIT_CONFIG_*` slot map (string values, since env vars are
 * strings). Mirrors `env-file-writer.ts` exactly: clear inherited helpers
 * (empty value) then add ours for the GitHub URLs only, never as the generic
 * `credential.helper` (#2290: a generic registration made git ask it for every
 * HTTPS host); `useHttpPath` so the helper routes per-org by the repo-owner
 * path segment; then (when enabled) the SSH->HTTPS rewrite slots (rules 1/2
 * host-level always; rules 3/4 full-repo-path identity when the repo is
 * known), then author identity. Indices and GIT_CONFIG_COUNT are computed from
 * a running counter so the appended sections shift cleanly:
 *   0-5   credential-helper slots
 *   6-9   SSH->HTTPS rewrite (2 or 4, when `sshRewrite`)
 *   next  user.name / user.email (when both author fields supplied)
 */
function buildGitSlots(
  helperPath: string,
  gitAuthorName?: string,
  gitAuthorEmail?: string,
  sshRewrite: boolean = isSshRewriteEnabled(),
  sshRewriteRepo?: RepoIdentity,
  extraHosts: readonly string[] = [],
): Record<string, string> {
  const hasAuthor = Boolean(gitAuthorName) && Boolean(gitAuthorEmail);
  const set: Record<string, string> = {
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.https://github.com.helper',
    GIT_CONFIG_VALUE_1: '',
    GIT_CONFIG_KEY_2: 'credential.https://github.com.helper',
    GIT_CONFIG_VALUE_2: helperPath,
    GIT_CONFIG_KEY_3: 'credential.https://gist.github.com.helper',
    GIT_CONFIG_VALUE_3: '',
    GIT_CONFIG_KEY_4: 'credential.https://gist.github.com.helper',
    GIT_CONFIG_VALUE_4: helperPath,
    GIT_CONFIG_KEY_5: 'credential.https://github.com.useHttpPath',
    GIT_CONFIG_VALUE_5: 'true',
  };
  let idx = 6;
  for (const entry of extraHostHelperEntries(extraHosts, helperPath)) {
    set[`GIT_CONFIG_KEY_${idx}`] = entry.key;
    set[`GIT_CONFIG_VALUE_${idx}`] = entry.value;
    idx++;
  }
  if (sshRewrite) {
    for (const rule of sshRewriteEntries(sshRewriteRepo, extraHosts)) {
      set[`GIT_CONFIG_KEY_${idx}`] = rule.key;
      set[`GIT_CONFIG_VALUE_${idx}`] = rule.value;
      idx++;
    }
  }
  if (hasAuthor) {
    set[`GIT_CONFIG_KEY_${idx}`] = 'user.name';
    set[`GIT_CONFIG_VALUE_${idx}`] = gitAuthorName as string;
    idx++;
    set[`GIT_CONFIG_KEY_${idx}`] = 'user.email';
    set[`GIT_CONFIG_VALUE_${idx}`] = gitAuthorEmail as string;
    idx++;
  }
  // GIT_CONFIG_COUNT first for byte-stable, deterministic output.
  return { GIT_CONFIG_COUNT: String(idx), ...set };
}

/** Parse the existing config.toml, or `{}` when absent / unparseable (we never
 * clobber a malformed file — see install/clear guards). */
function readConfig(path: string): {
  cfg: Record<string, unknown>;
  exists: boolean;
  parsed: boolean;
} {
  if (!existsSync(path)) return { cfg: {}, exists: false, parsed: true };
  try {
    return {
      cfg: parse(readFileSync(path, 'utf-8')) as Record<string, unknown>,
      exists: true,
      parsed: true,
    };
  } catch {
    return { cfg: {}, exists: true, parsed: false };
  }
}

/** Atomic write (temp + rename) so a concurrent Codex startup never reads a
 * half-written config.toml. New files are 0600 (owner-only). */
function writeConfig(path: string, cfg: Record<string, unknown>): void {
  const dir = join(path, '..');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${path}.spellguard.tmp`;
  writeFileSync(tmp, stringify(cfg), { mode: 0o600 });
  renameSync(tmp, path);
}

export interface CodexShellEnvPolicyArgs {
  /** Absolute path to the bundled `spellguard-git-helper`. */
  helperPath: string;
  /**
   * Per-agent gh config dir (`GH_CONFIG_DIR`). When supplied it is (re)written;
   * when omitted an existing pin is PRESERVED (the daemon's rotation path may
   * refresh the git slots without re-deriving the gh dir). Cleared by
   * `clearCodexShellEnvPolicy`.
   */
  ghConfigDir?: string;
  gitAuthorName?: string;
  gitAuthorEmail?: string;
  /**
   * Include the session-scoped SSH->HTTPS `insteadOf` rewrite slots. Defaults to
   * `isSshRewriteEnabled()` (on unless `SPELLGUARD_SSH_REWRITE` is
   * 0/off/false/no). See `git-insteadof-rules.ts`.
   */
  sshRewrite?: boolean;
  /**
   * Origin repo identity (case-preserved owner/repo). When supplied AND
   * `sshRewrite` is on, adds the full-repo-path IDENTITY rules (3 & 4) that
   * out-specify a user's global force-SSH rule. Set by session-start when
   * handling a detected SSH remote. See `git-insteadof-rules.ts`.
   */
  sshRewriteRepo?: RepoIdentity;
  /**
   * Sorted unique grant hosts beyond github.com (from
   * `wiringExtraHosts(configDir)`). Each host gets URL-specific helper
   * reset+set+useHttpPath slots after slot 5 and SSH->HTTPS rewrite rules
   * after the github.com rewrite rules.
   */
  extraHosts?: readonly string[];
  /** Override `~/.codex` (CODEX_HOME) — tests point this at a temp dir. */
  codexHome?: string;
}

/**
 * Install / refresh the Spellguard `[shell_environment_policy]` block. Idempotent
 * — a second identical call yields a byte-identical config.toml.
 */
export function installCodexShellEnvPolicy(
  args: CodexShellEnvPolicyArgs,
): void {
  const path = configTomlPath(args.codexHome);
  const { cfg, exists, parsed } = readConfig(path);
  // Refuse to clobber a config.toml we couldn't parse — Codex itself can't run
  // with a malformed config, so the user has a louder signal already.
  if (exists && !parsed) return;

  const sepRaw = cfg.shell_environment_policy;
  const sep =
    sepRaw && typeof sepRaw === 'object'
      ? (sepRaw as Record<string, unknown>)
      : {};
  const existingSet =
    sep.set && typeof sep.set === 'object'
      ? (sep.set as Record<string, unknown>)
      : {};

  // Keep the user's own `set` vars; drop every key we manage (canonical
  // ordering, and so an author→no-author transition removes stale author slots).
  const userVars = omitManagedSetKeys(existingSet);
  const existingGh = existingSet.GH_CONFIG_DIR;
  const effectiveGh =
    args.ghConfigDir ??
    (typeof existingGh === 'string' ? existingGh : undefined);

  // Fixed key order: user vars, then our git slots, then GH_CONFIG_DIR last —
  // makes repeated identical installs byte-stable (idempotency).
  const nextSet: Record<string, unknown> = {
    ...userVars,
    ...buildGitSlots(
      args.helperPath,
      args.gitAuthorName,
      args.gitAuthorEmail,
      args.sshRewrite,
      args.sshRewriteRepo,
      args.extraHosts,
    ),
    // Defense in depth: Codex's default shell policy strips token-shaped env
    // names, but explicit empties ensure ambient GitHub auth can never outrank
    // the pinned per-agent GH_CONFIG_DIR if that default changes.
    GH_TOKEN: '',
    GITHUB_TOKEN: '',
  };
  if (effectiveGh) nextSet.GH_CONFIG_DIR = effectiveGh;

  cfg.shell_environment_policy = {
    ...omit(sep, ['inherit', 'set']),
    inherit: 'core',
    set: nextSet,
  };

  writeConfig(path, cfg);
}

/**
 * Remove the Spellguard-managed keys on a full revoke / reset. Only our keys go
 * — the user's unrelated `set` vars and tables survive. When nothing of the
 * user's remains in the block, the whole `[shell_environment_policy]` table is
 * dropped so we leave no footprint.
 */
export function clearCodexShellEnvPolicy(args?: { codexHome?: string }): void {
  const path = configTomlPath(args?.codexHome);
  const { cfg, exists, parsed } = readConfig(path);
  if (!exists || !parsed) return; // nothing to clear / don't touch malformed

  const sepRaw = cfg.shell_environment_policy;
  if (!sepRaw || typeof sepRaw !== 'object') return;
  const sep = sepRaw as Record<string, unknown>;

  const existingSet =
    sep.set && typeof sep.set === 'object'
      ? (sep.set as Record<string, unknown>)
      : {};
  const userVars = omitManagedSetKeys(existingSet);

  // Rebuild the block without our managed `set` keys (and without `set` at all
  // when only ours were there).
  const rebuilt: Record<string, unknown> =
    Object.keys(userVars).length > 0
      ? { ...sep, set: userVars }
      : omit(sep, ['set']);

  // If only our `inherit = "core"` is left (no `set`, no user keys), drop the
  // whole table — full footprint removal. (stringify can't serialize an
  // `undefined`, so omit the key entirely rather than nulling it.)
  const nonInherit = Object.keys(rebuilt).filter((k) => k !== 'inherit');
  const cleaned =
    nonInherit.length === 0
      ? omit(cfg, ['shell_environment_policy'])
      : { ...cfg, shell_environment_policy: rebuilt };

  writeConfig(path, cleaned);
}
