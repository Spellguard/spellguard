// SPDX-License-Identifier: Apache-2.0

import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { type PushArgs, parsePushArgs } from './push-args';
import { type GitFailure, runGit } from './run-git';

/**
 * The commits a push is about to send (internal design notes,
 * section 2, "How the outgoing commits are found"):
 *
 *   git rev-list --topo-order <sources> --not <already on the remote>
 *
 * "Already on the remote" is the push remote's tracking refs, or every
 * tracking ref when the push names a URL no configured remote has. The
 * sources come from the push's arguments, and fall back to every local
 * branch and tag when the arguments can't be read.
 */

export interface OutgoingInput {
  /** The directory the push runs in. */
  cwd: string;
  /** The push's words after `push`. */
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
  /** Epoch milliseconds after which git is stopped. */
  deadline: number;
  /** The newest commits to list; older ones are counted as omitted. */
  maxCommits: number;
}

export type OutgoingCommits =
  | {
      kind: 'commits';
      /** Oldest first, at most `maxCommits`, the newest ones. */
      shas: string[];
      /** Whether older outgoing commits were left out by the limit. */
      omitted: boolean;
      /** Commits whose parents are cut off by a shallow clone. */
      shallowBoundary: ReadonlySet<string>;
      /** The remote whose tracking refs were excluded; null for all of them. */
      remote: string | null;
    }
  /** The push sends no commit: a delete, a dry run, or no source. */
  | { kind: 'nothing'; why: 'delete' | 'dry_run' | 'no_sources' }
  | { kind: 'error'; failure: GitFailure };

interface GitConfig {
  get(key: string): string | undefined;
  remotes: ReadonlySet<string>;
  /** Each configured URL and push URL, to the remote that has it. */
  remoteByUrl: ReadonlyMap<string, string>;
  /** Remotes with a `remote.<name>.push` refspec. */
  remotesWithPushRefspec: ReadonlySet<string>;
  /** Remotes with `remote.<name>.mirror = true`. */
  mirrorRemotes: ReadonlySet<string>;
}

const HEX_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export async function listOutgoingCommits(
  input: OutgoingInput,
): Promise<OutgoingCommits> {
  const push = parsePushArgs(input.args);
  if (push.dryRun && push.unreadable === undefined) {
    return { kind: 'nothing', why: 'dry_run' };
  }
  const options = { cwd: input.cwd, env: input.env, deadline: input.deadline };

  const [config, head, shallowPath] = await Promise.all([
    runGit(['config', '-z', '--list'], options),
    runGit(['symbolic-ref', '-q', 'HEAD'], options),
    runGit(['rev-parse', '--git-path', 'shallow'], options),
  ]);
  if (!config.ok) return gitError(config.failure);
  if (!shallowPath.ok) return gitError(shallowPath.failure);
  // symbolic-ref exits 1 on a detached HEAD; anything else is an error.
  if (!head.ok && head.exitCode !== 1) return gitError(head.failure);
  const branchRef = head.ok ? head.stdout.trim() : null;
  const branch = branchRef?.startsWith('refs/heads/')
    ? branchRef.slice('refs/heads/'.length)
    : null;
  const gitConfig = readConfig(config.stdout);

  const remote = pushRemote(push, gitConfig, branch);
  const positive = positiveRevisions(push, gitConfig, remote, branch);
  if (positive.kind === 'nothing') return positive;

  const shas: string[] = [];
  if (positive.expressions.length > 0) {
    const resolved = await runGit(
      ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
      {
        ...options,
        input: `${positive.expressions.map((e) => `${e}^{commit}`).join('\n')}\n`,
      },
    );
    if (!resolved.ok) return gitError(resolved.failure);
    for (const line of resolved.stdout.split('\n')) {
      const [sha, type] = line.split(' ');
      // A source that names no commit makes git refuse the push.
      if (type === 'commit' && HEX_SHA.test(sha)) shas.push(sha);
    }
  }
  if (shas.length === 0 && positive.pseudo.length === 0) {
    return { kind: 'nothing', why: 'no_sources' };
  }

  const exclude =
    remote === null ? '--remotes' : `--remotes=${escapeGlob(remote)}`;
  const listed = await runGit(
    [
      'rev-list',
      '--topo-order',
      `--max-count=${input.maxCommits + 1}`,
      ...shas,
      ...positive.pseudo,
      '--not',
      exclude,
    ],
    options,
  );
  if (!listed.ok) return gitError(listed.failure);
  const newestFirst = listed.stdout.split('\n').filter((l) => HEX_SHA.test(l));
  const omitted = newestFirst.length > input.maxCommits;
  const kept = newestFirst.slice(0, input.maxCommits).reverse();

  return {
    kind: 'commits',
    shas: kept,
    omitted,
    shallowBoundary: await readShallow(input.cwd, shallowPath.stdout.trim()),
    remote,
  };
}

function gitError(failure: GitFailure): OutgoingCommits {
  return { kind: 'error', failure };
}

/**
 * `git config -z --list`: entries end in NUL, and a key is separated from
 * its value by a newline. A key with no newline has no value.
 */
function readConfig(raw: string): GitConfig {
  const values = new Map<string, string>();
  const remotes = new Set<string>();
  const remoteByUrl = new Map<string, string>();
  const remotesWithPushRefspec = new Set<string>();
  const mirrorRemotes = new Set<string>();
  for (const entry of raw.split('\u0000')) {
    if (entry === '') continue;
    const newline = entry.indexOf('\n');
    const key = newline < 0 ? entry : entry.slice(0, newline);
    const value = newline < 0 ? '' : entry.slice(newline + 1);
    // Section and variable names are lowercase in this listing; a remote's
    // or a branch's name keeps its case. A later value wins, as git reads it.
    values.set(key, value);
    if (key.startsWith('remote.')) {
      const lastDot = key.lastIndexOf('.');
      if (lastDot > 'remote.'.length) {
        const name = key.slice('remote.'.length, lastDot);
        const variable = key.slice(lastDot + 1);
        remotes.add(name);
        if (variable === 'url' || variable === 'pushurl') {
          remoteByUrl.set(value, name);
        }
        if (variable === 'push') remotesWithPushRefspec.add(name);
        if (variable === 'mirror') {
          if (value.toLowerCase() === 'true') mirrorRemotes.add(name);
          else mirrorRemotes.delete(name);
        }
      }
    }
  }
  return {
    get: (key) => values.get(key),
    remotes,
    remoteByUrl,
    remotesWithPushRefspec,
    mirrorRemotes,
  };
}

/**
 * The configured remote whose tracking refs stand for "already there", or
 * null when the push goes to a URL or path no remote names. With no
 * repository word, git picks `branch.<b>.pushRemote`, then
 * `remote.pushDefault`, then `branch.<b>.remote`, then `origin`.
 */
function pushRemote(
  push: PushArgs,
  config: GitConfig,
  branch: string | null,
): string | null {
  const named = push.repository;
  if (named !== undefined) {
    if (config.remotes.has(named)) return named;
    return config.remoteByUrl.get(named) ?? null;
  }
  const chosen =
    (branch !== null ? config.get(`branch.${branch}.pushremote`) : undefined) ??
    config.get('remote.pushdefault') ??
    (branch !== null ? config.get(`branch.${branch}.remote`) : undefined) ??
    'origin';
  return config.remotes.has(chosen) ? chosen : null;
}

type Positive =
  | { kind: 'revisions'; expressions: string[]; pseudo: string[] }
  | { kind: 'nothing'; why: 'delete' | 'no_sources' };

function positiveRevisions(
  push: PushArgs,
  config: GitConfig,
  remote: string | null,
  branch: string | null,
): Positive {
  const expressions: string[] = [];
  const pseudo = new Set<string>();
  for (const source of push.sources) {
    if (source.kind === 'widest') {
      pseudo.add('--branches');
      pseudo.add('--tags');
    } else {
      expressions.push(source.expression);
    }
  }
  if (push.mirror) {
    pseudo.add('--branches');
    pseudo.add('--tags');
  }
  if (push.allBranches) pseudo.add('--branches');
  if (push.tags) pseudo.add('--tags');

  const defaultApplies =
    !push.hasRefspecs && !push.mirror && !push.allBranches && !push.tags;
  if (push.deleteRefs && defaultApplies && push.unreadable === undefined) {
    return { kind: 'nothing', why: 'delete' };
  }
  if (push.hasRefspecs && expressions.length === 0 && pseudo.size === 0) {
    // Every refspec was a delete or a negative one.
    return { kind: 'nothing', why: 'delete' };
  }
  if (defaultApplies && push.unreadable === undefined) {
    const pushDefault = config.get('push.default') ?? 'simple';
    const hasPushRefspec =
      remote !== null && config.remotesWithPushRefspec.has(remote);
    const isMirrorRemote = remote !== null && config.mirrorRemotes.has(remote);
    if (isMirrorRemote || hasPushRefspec) {
      pseudo.add('--branches');
      pseudo.add('--tags');
      if (hasPushRefspec) expressions.push('HEAD');
    } else if (pushDefault === 'matching') {
      pseudo.add('--branches');
    } else if (pushDefault === 'nothing' || branch === null) {
      return { kind: 'nothing', why: 'no_sources' };
    } else {
      expressions.push(`refs/heads/${branch}`);
    }
  }
  return { kind: 'revisions', expressions, pseudo: [...pseudo] };
}

/** `--remotes=<name>` reads its value as a glob; remote names hold none. */
function escapeGlob(name: string): string {
  return name.replace(/[*?[\\]/g, '\\$&');
}

/** The shallow clone's boundary commits, from git's `shallow` file. */
async function readShallow(
  cwd: string,
  path: string,
): Promise<ReadonlySet<string>> {
  if (path === '') return new Set();
  const absolute = isAbsolute(path) ? path : join(cwd, path);
  try {
    const text = await readFile(absolute, 'utf8');
    return new Set(text.split('\n').filter((line) => HEX_SHA.test(line)));
  } catch {
    return new Set();
  }
}
