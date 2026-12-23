// SPDX-License-Identifier: Apache-2.0

/**
 * Attribute a Bash command to the GitHub repositories it would mutate.
 *
 * This module used to carry its own copy of the separator regex and split the
 * raw command text before tokenizing, so it disagreed with `detectGitOp` about
 * what a command runs (#793): the hook classified with one parser and
 * attributed with another. Both now read the same tokenized segments from
 * `git-command-parser`.
 *
 * Three rules follow from that shared view:
 *  - `cd` is segment-scoped, and the scope nests. A `cd` in segment k sets the
 *    working directory for segments k+1..n, so `cd /worktree && git push origin b`
 *    is attributed to the worktree's remote and not to whatever directory the
 *    session happens to be sitting in; a `cd` inside `( … )` or inside an
 *    unwrapped `sh -c` payload is restored when that subshell closes.
 *  - Every mutation in the command is a target, not just a lone one. A
 *    fetch-merge-push chain, or a push followed by `gh pr create`, resolves each
 *    GitHub target and requires a credential for all of them.
 *  - Failure to attribute is its own state. It is NOT "no credential": the
 *    caller must say what could not be attributed rather than send an operator
 *    hunting for a credential problem that does not exist.
 */

import { homedir } from 'node:os';
import { isAbsolute, join, resolve as resolvePath } from 'node:path';
import {
  CASE_BRANCH_ENDS,
  type ShellSegment,
  UNKNOWN_IN_SHELL,
  assignedNames,
  commandWordIndex,
  definesFunction,
  detectGhPrCreate,
  detectGitOps,
  gitConfigWriteReason,
  inShellCommandIndex,
  isGhPrCreate,
  parseGitCommand,
  segmentAssignments,
  segmentXargsMode,
  segmentXargsReplaceString,
  tokenizeShellCommandDetailed,
  unresolvedMutationReason,
} from './git-command-parser';
import { parseGitRemote } from './git-remote-canonicalizer';
import { isShellCommandTool } from './shell-tool';

type GitExec = (cmd: string, opts: { cwd: string; encoding: 'utf8' }) => string;

const PUSH_VALUE_OPTIONS = new Set([
  '-o',
  '--push-option',
  '--receive-pack',
  '--exec',
]);

/**
 * The GitHub targets a command mutates.
 *
 * `unattributed` is deliberately distinct from "no credential": it means the
 * command could not be tied to a repository at all, so no credential question
 * was even asked.
 */
export type CommandGithubTargets =
  | { state: 'no-mutation' }
  | { state: 'resolved'; remoteUrls: string[] }
  | { state: 'unattributed'; reason: string };

interface MutationTarget {
  /** Working directory in effect for this command; null when unknown. */
  cwd: string | null;
  /** True when the directory came from the command itself, not the session. */
  absoluteCwd: boolean;
  /** `<remote>` / URL / `OWNER/REPO` named on the command line. */
  repository?: string;
  explicitGhRepository?: boolean;
  /** A `git push`'s words after `push`, for the push secret scan (#2277). */
  pushArgs?: string[];
  /** True when an earlier segment in the command makes or changes commits. */
  commitsChangeFirst?: boolean;
  /** Set when the command cannot be attributed at all. */
  unattributed?: string;
}

/**
 * A path we can resolve without running a shell. A leading `~/` is fine — it is
 * this process's own home — but `~someone-else` is not, and neither is anything
 * carrying a variable or a substitution.
 */
function literalPath(value: string | undefined): boolean {
  if (value === undefined || value.length === 0) return false;
  if (value.startsWith('-')) return false;
  if (value.includes('$') || value.includes('`')) return false;
  if (value.startsWith('~') && value !== '~' && !value.startsWith('~/')) {
    return false;
  }
  return true;
}

/** Expand a leading `~` / `~/` against this process's home directory. */
function expandHome(value: string): string {
  if (value === '~') return homedir();
  if (value.startsWith('~/')) return join(homedir(), value.slice(2));
  return value;
}

/** True when the literal path names a directory without needing a cwd. */
function isRootedPath(value: string): boolean {
  return isAbsolute(value) || value === '~' || value.startsWith('~/');
}

/**
 * The repository a push names: its first positional argument, else the value
 * of `--repo` (which git uses only when no positional repository is given,
 * #2081), else undefined for the default remote.
 */
function pushRepository(args: string[]): string | undefined {
  const named = pushRepositoryWords(args);
  return named.positional ?? named.repoOption;
}

/**
 * The repository words a push names: its first positional argument, and the
 * value of `--repo`. A short cluster carrying `o` takes a push option value
 * (`-uo origin` pushes to the NEXT positional, #2081).
 */
function pushRepositoryWords(args: string[]): {
  positional?: string;
  repoOption?: string;
} {
  let repoOption: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const word = args[index];
    if (word === '--') return { positional: args[index + 1], repoOption };
    if (!word.startsWith('-')) return { positional: word, repoOption };
    const option = readPushOption(word, args[index + 1]);
    if (option.repo !== undefined) repoOption = option.repo;
    if (option.consumesNext) index++;
  }
  return { repoOption };
}

/** git push's long options, to resolve git's unique-prefix abbreviations. */
const PUSH_LONG_OPTIONS = [
  '--all',
  '--branches',
  '--prune',
  '--mirror',
  '--dry-run',
  '--porcelain',
  '--delete',
  '--tags',
  '--follow-tags',
  '--signed',
  '--no-signed',
  '--atomic',
  '--no-atomic',
  '--push-option',
  '--receive-pack',
  '--exec',
  '--force',
  '--force-with-lease',
  '--no-force-with-lease',
  '--force-if-includes',
  '--no-force-if-includes',
  '--repo',
  '--set-upstream',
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
];

/** The long option git reads `name` as: itself, or the one it uniquely abbreviates. */
function pushLongOption(name: string): string {
  if (PUSH_LONG_OPTIONS.includes(name)) return name;
  const matches = PUSH_LONG_OPTIONS.filter((option) => option.startsWith(name));
  return matches.length === 1 ? matches[0] : name;
}

/**
 * What one push option says about the repository, and whether it takes the
 * next word as its value: `-o x` and a short cluster ending in `o` (`-uo x`,
 * `-4o x`), and `--push-option`, `--receive-pack`, `--exec` and `--repo` or
 * an abbreviation of one (#2081).
 */
function readPushOption(
  word: string,
  next: string | undefined,
): { repo?: string; consumesNext: boolean } {
  if (!word.startsWith('--')) {
    return { consumesNext: /^-[A-Za-z0-9]*o$/.test(word) };
  }
  const equals = word.indexOf('=');
  const name = pushLongOption(equals < 0 ? word : word.slice(0, equals));
  const inline = equals < 0 ? undefined : word.slice(equals + 1);
  const takesValue = name === '--repo' || PUSH_VALUE_OPTIONS.has(name);
  return {
    repo: name === '--repo' ? (inline ?? next) : undefined,
    consumesNext: takesValue && inline === undefined,
  };
}

/** Environment a push can be redirected through, set for the command. */
const GIT_REDIRECTING_ENV =
  /^(?:GIT_DIR|GIT_WORK_TREE|GIT_NAMESPACE|GIT_CONFIG\w*)$/;

/**
 * Why a push's repository is not in the command text even though it names
 * one, or null: environment that redirects git (`GIT_DIR=…`,
 * `GIT_CONFIG_*`), or `xargs` adding or substituting words from its input.
 */
function pushTargetHiddenReason(
  words: string[],
  args: string[],
): string | null {
  for (const name of segmentAssignments(words).keys()) {
    if (GIT_REDIRECTING_ENV.test(name)) {
      return `the push sets ${name}, which can redirect which repository it writes to`;
    }
  }
  const mode = segmentXargsMode(words);
  if (mode === 'none') return null;
  const { positional, repoOption } = pushRepositoryWords(args);
  const placeholder = segmentXargsReplaceString(words);
  const fromInput =
    mode === 'append'
      ? positional === undefined
      : placeholder !== null &&
        [positional, repoOption].some((word) => word?.includes(placeholder));
  return fromInput || (mode === 'replace' && positional === undefined)
    ? 'xargs adds words read from its input to the push, so the repository it writes to is not in the command text'
    : null;
}

/**
 * Characters of path one command's scan may resolve while it follows `cd` and
 * `git -C`. Each step resolves the whole directory again, so a chain of them
 * (`cd a; cd a; …`, `git -C a -C a …`) cost time quadratic in the command, and
 * the gate's hook runs under a timeout after which the host runs the command
 * unchecked: 64 KB of `-C a` took 2.1 s (#2185). Past the budget the directory
 * is unknown, so a push that depends on it is unattributed and blocked. A real
 * command spends a few thousand.
 */
const DIRECTORY_WORK_BUDGET = 1_000_000;

/** What is left of one scan's `DIRECTORY_WORK_BUDGET`. */
interface DirectoryWork {
  left: number;
}

/** `resolvePath(base, relative)`, or null once the scan's budget is spent. */
function resolveDirectory(
  work: DirectoryWork,
  base: string,
  relative: string,
): string | null {
  work.left -= base.length + relative.length;
  return work.left < 0 ? null : resolvePath(base, relative);
}

function applyChdirs(
  chdirs: string[],
  cwd: string | null,
  work: DirectoryWork,
): { cwd: string | null; absolute: boolean } {
  let effective = cwd;
  let absolute = false;
  for (const dir of chdirs) {
    if (!literalPath(dir)) return { cwd: null, absolute };
    if (isRootedPath(dir)) {
      effective = expandHome(dir);
      absolute = true;
    } else if (effective === null) {
      return { cwd: null, absolute };
    } else {
      effective = resolveDirectory(work, effective, dir);
      if (effective === null) return { cwd: null, absolute };
    }
  }
  return { cwd: effective, absolute };
}

function gitPushTarget(
  words: string[],
  cwd: string | null,
  cwdFromCommand: boolean,
  work: DirectoryWork,
): MutationTarget | null {
  const git = parseGitCommand(words);
  if (git?.subcommand !== 'push') return null;
  const moved = applyChdirs(git.chdirs, cwd, work);
  if (git.redirected) {
    return {
      cwd: moved.cwd,
      absoluteCwd: false,
      unattributed:
        'the push carries a git global option (-c / --git-dir / --work-tree / --namespace) that can redirect which remote it writes to',
    };
  }
  const hidden = pushTargetHiddenReason(words, git.args);
  if (hidden) {
    return { cwd: moved.cwd, absoluteCwd: false, unattributed: hidden };
  }
  return {
    cwd: moved.cwd,
    absoluteCwd: cwdFromCommand || moved.absolute,
    repository: pushRepository(git.args),
    pushArgs: git.args,
  };
}

function ghMutationTarget(
  words: string[],
  cwd: string | null,
  cwdFromCommand: boolean,
): MutationTarget | null {
  if (!isGhPrCreate(words)) return null;
  const unattributed = (reason: string): MutationTarget => ({
    cwd,
    absoluteCwd: false,
    unattributed: reason,
  });
  // xargs can add `-R other` after every visible option, and gh takes the
  // last one, so no visible repository can be trusted under it.
  if (segmentXargsMode(words) !== 'none') {
    return unattributed(
      'xargs adds words read from its input to `gh pr create`, so the repository it writes to is not in the command text',
    );
  }
  const assignments = segmentAssignments(words);
  if (assignments.has('GH_HOST')) {
    return unattributed(
      '`gh pr create` runs with GH_HOST set for another host',
    );
  }
  const flagged = ghRepositoryFlag(words);
  if (flagged === null) {
    return unattributed('`gh pr create --repo` was given no repository');
  }
  const repository = flagged ?? assignments.get('GH_REPO');
  return repository === undefined
    ? { cwd, absoluteCwd: cwdFromCommand }
    : { cwd, absoluteCwd: true, repository, explicitGhRepository: true };
}

/**
 * The repository `gh` is pointed at by `-R` / `--repo`: the LAST one, as gh
 * reads them; undefined when none is given; null when one has no value.
 * `-R` overrides a `GH_REPO` set for the command.
 */
function ghRepositoryFlag(words: string[]): string | null | undefined {
  const ghIndex = commandWordIndex(words, 'gh');
  let repository: string | null | undefined;
  for (let index = ghIndex + 1; index < words.length; index++) {
    const word = words[index];
    if (word === '--repo' || word === '-R') {
      repository = words[index + 1] || null;
      index++;
    } else if (word.startsWith('--repo=')) {
      repository = word.slice('--repo='.length) || null;
    } else if (word.startsWith('-R') && word.length > 2) {
      repository = word.slice(2);
    }
  }
  return repository;
}

/** Apply a segment's directory change to the running working directory. */
const CD_OPTIONS: ReadonlySet<string> = new Set(['-L', '-P', '-e', '-@', '--']);

const DIRECTORY_COMMANDS: ReadonlySet<string> = new Set([
  'cd',
  'pushd',
  'popd',
]);

function applyDirectoryChange(
  words: string[],
  cwd: string | null,
  cdpath: boolean,
  work: DirectoryWork,
): { cwd: string | null; absolute: boolean } | null {
  // Only a `cd` this shell runs moves it: behind `env`, `sudo` or `timeout`
  // it is a program in a child process, and moves nothing.
  const at = inShellCommandIndex(words, DIRECTORY_COMMANDS);
  if (at === UNKNOWN_IN_SHELL) return { cwd: null, absolute: false };
  // `pushd -n` only adds to the stack.
  if (at < 0 || (words[at] === 'pushd' && words.includes('-n'))) return null;
  const args = words.slice(at + 1);
  const operands = args.filter((word) => !word.startsWith('-'));
  const [operand] = operands;
  // bash's `cd` takes -L, -P, -e and -@; another option is refused, or read
  // some other way by another shell.
  const strange = args.some(
    (word) => word.startsWith('-') && !CD_OPTIONS.has(word),
  );
  // Not knowable here: `popd`, a bare `cd` ($HOME), `cd -` ($OLDPWD), a stack
  // rotation (`pushd +1`), and more than one operand (bash refuses it; older
  // shells take the first).
  const unknown =
    strange ||
    words[at] === 'popd' ||
    operands.length !== 1 ||
    operand === undefined ||
    operand.startsWith('+') ||
    !literalPath(operand);
  if (unknown) return { cwd: null, absolute: false };
  if (isRootedPath(operand)) {
    return { cwd: expandHome(operand), absolute: true };
  }
  // With CDPATH set, `cd name` may go to a directory under any of its
  // entries; only `./name` and `../name` stay relative.
  const searched = cdpath && !/^\.\.?(?:\/|$)/.test(operand);
  if (cwd === null || searched) return { cwd: null, absolute: false };
  return { cwd: resolveDirectory(work, cwd, operand), absolute: false };
}

/**
 * The git processes one command's attribution may start. Each is a git process
 * (milliseconds apiece, more on a slow box), and the gate's hook waits on them
 * under a timeout after which the host runs the command unchecked:
 * `git push; ` 200 times, a 2,000-character command, started 1,200 of them and
 * took 8.5 s (#2185). So each lookup runs once per command and directory, and
 * past this many a lookup answers nothing, which leaves its target
 * unattributed and the push blocked. One directory's default remote takes at
 * most six, so this covers four directories.
 */
const MAX_GIT_LOOKUPS = 24;

/** The git lookups of one command's attribution. */
interface GitLookups {
  exec: GitExec;
  /** Answers so far, by directory and command. */
  answers: Map<string, string | undefined>;
  /** Set once a lookup was refused for want of budget. */
  refused: boolean;
}

function gitLookups(exec: GitExec): GitLookups {
  return { exec, answers: new Map(), refused: false };
}

function run(
  git: GitLookups,
  cwd: string,
  command: string,
): string | undefined {
  // A path never holds a NUL, so the key is unambiguous.
  const key = `${cwd}\0${command}`;
  if (git.answers.has(key)) return git.answers.get(key);
  if (git.answers.size >= MAX_GIT_LOOKUPS) {
    git.refused = true;
    return undefined;
  }
  let answer: string | undefined;
  try {
    answer = git.exec(command, { cwd, encoding: 'utf8' }).trim() || undefined;
  } catch {
    answer = undefined;
  }
  git.answers.set(key, answer);
  return answer;
}

function namedRemoteUrl(
  git: GitLookups,
  cwd: string,
  name: string,
): string | undefined {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return undefined;
  return run(git, cwd, `git remote get-url --push ${name}`);
}

function defaultRemoteName(git: GitLookups, cwd: string): string | undefined {
  const branch = run(git, cwd, 'git symbolic-ref --quiet --short HEAD');
  if (branch && /^[A-Za-z0-9._/-]+$/.test(branch)) {
    const pushRemote = run(
      git,
      cwd,
      `git config --get branch.${branch}.pushRemote`,
    );
    if (pushRemote) return pushRemote;
  }
  const pushDefault = run(git, cwd, 'git config --get remote.pushDefault');
  if (pushDefault) return pushDefault;
  if (branch && /^[A-Za-z0-9._/-]+$/.test(branch)) {
    const remote = run(git, cwd, `git config --get branch.${branch}.remote`);
    if (remote && remote !== '.') return remote;
  }
  const remotes =
    run(git, cwd, 'git remote')?.split(/\s+/).filter(Boolean) ?? [];
  if (remotes.length === 1) return remotes[0];
  return remotes.includes('origin') ? 'origin' : undefined;
}

/**
 * The URL a target's repository names. `OWNER/REPO` is GitHub shorthand only
 * to gh: git reads it as a remote name or a path, which is left unresolved.
 */
function repositoryToUrl(
  git: GitLookups,
  cwd: string | null,
  target: { repository: string; explicitGhRepository?: boolean },
): string | undefined {
  const { repository } = target;
  if (parseGitRemote(repository)) return repository;
  if (/^[^/\s]+\/[^/\s]+$/.test(repository)) {
    return target.explicitGhRepository
      ? `https://github.com/${repository}`
      : undefined;
  }
  return cwd === null ? undefined : namedRemoteUrl(git, cwd, repository);
}

function remoteUrlForCwd(git: GitLookups, cwd: string): string | undefined {
  const remote = defaultRemoteName(git, cwd);
  return remote ? namedRemoteUrl(git, cwd, remote) : undefined;
}

interface ScannedCommand {
  targets: MutationTarget[];
  /** Directory in effect for the last `git` segment, for the no-mutation case. */
  fallbackCwd: string;
  commitCwd?: string | null;
  /**
   * Why the whole command is unattributed before any target is looked at: it
   * could not be tokenized, or a segment may be a gated mutation whose program
   * or subcommand is only known at run time (#2081).
   */
  unattributed?: string;
}

interface ScanState {
  targets: MutationTarget[];
  cwd: string | null;
  cwdFromCommand: boolean;
  fallbackCwd: string;
  commitCwd?: string | null;
  /** Every name the command assigns or exports anywhere. */
  assigned: Set<string>;
  /** Set once a step writes git configuration or a remote. */
  configChanged?: string;
  /** Set once a step makes, moves or rewrites commits or refs. */
  commitsChanged: boolean;
  /** The directory holds only through the rest of the current `&&` chain. */
  chainCwd: boolean;
  /**
   * The directory holds only while the compound command it was set in, at
   * this depth, is open and on the same branch.
   */
  holdDepth: number | null;
  /** The current and-or list has run a `||`, so what follows is conditional. */
  listHadOr: boolean;
  /** The operator before the segment being scanned. */
  before?: string;
  /** How many compound commands (`if`, `while`, `{ …; }`, …) are open. */
  compoundDepth: number;
  /**
   * The open loops, outermost first: the depth inside each, and how many
   * targets were recorded before it began.
   */
  loops: Array<{ depth: number; firstTarget: number }>;
  /** A relative `cd` may follow CDPATH, set in the command or the environment. */
  cdpath: boolean;
  /** The command defines a function, whose body runs wherever it is called. */
  definesFunction: boolean;
  /** What is left of the scan's `DIRECTORY_WORK_BUDGET`. */
  directoryWork: DirectoryWork;
}

/**
 * Why a mutation target is not where its own segment says, because of
 * something ELSE in the command (#2081): an earlier step that wrote git
 * configuration or a remote (the remote's URL was read before the command
 * ran), or an `export GIT_DIR=…` / `GH_REPO=…` outside the segment's own
 * prefix, which that segment's target check already reads.
 */
function commandWideRedirect(
  kind: 'git' | 'gh',
  words: string[],
  state: ScanState,
): string | null {
  if (state.configChanged) return state.configChanged;
  const prefix = segmentAssignments(words);
  for (const name of state.assigned) {
    if (prefix.has(name)) continue;
    if (kind === 'git' && GIT_REDIRECTING_ENV.test(name)) {
      return `the command sets ${name}, which can redirect which repository a push writes to`;
    }
    if (kind === 'gh' && (name === 'GH_REPO' || name === 'GH_HOST')) {
      return `the command sets ${name}, which can change which repository \`gh pr create\` writes to`;
    }
  }
  return null;
}

/** The mutation target of one segment, if it has one. */
function segmentTarget(
  words: string[],
  state: ScanState,
): MutationTarget | null {
  const push = gitPushTarget(
    words,
    state.cwd,
    state.cwdFromCommand,
    state.directoryWork,
  );
  const target =
    push ?? ghMutationTarget(words, state.cwd, state.cwdFromCommand);
  if (!target || target.unattributed) return target;
  if (push && state.commitsChanged) target.commitsChangeFirst = true;
  const redirect = commandWideRedirect(push ? 'git' : 'gh', words, state);
  return redirect
    ? { cwd: target.cwd, absoluteCwd: false, unattributed: redirect }
    : target;
}

/**
 * Walk tokenized segments in order, tracking the working directory.
 *
 * Directory scope nests: a `(` pushes the current directory and the matching
 * `)` restores it, and an unwrapped `sh -c` payload runs with the directory in
 * effect at that point and cannot change it for what follows. Without that,
 * `(cd /w && git MUT) && git MUT` attributed the SECOND push to `/w`.
 */
interface SavedDirectory {
  cwd: string | null;
  fromCommand: boolean;
}

/**
 * Open or close a subshell's directory scope; false when the segment is not
 * a subshell boundary.
 */
function applySubshellBoundary(
  segment: ShellSegment,
  state: ScanState,
  stack: SavedDirectory[],
): boolean {
  if (segment.subshell === 'open') {
    stack.push({ cwd: state.cwd, fromCommand: state.cwdFromCommand });
    return true;
  }
  if (segment.subshell !== 'close') return false;
  const restored = stack.pop();
  if (restored) {
    state.cwd = restored.cwd;
    state.cwdFromCommand = restored.fromCommand;
  }
  return true;
}

function scanSegments(segments: ShellSegment[], state: ScanState): void {
  const stack: SavedDirectory[] = [];
  for (const segment of segments) {
    if (applySubshellBoundary(segment, state, stack)) continue;
    // A segment with no words can still run nested scripts: an arithmetic
    // command's substitutions, or a bare heredoc's or redirection's.
    if (segment.words.length > 0 || segment.nested) {
      endHoldAtBranch(segment, state);
      openLoops(segment, state);
      scanSegment(segment, state);
      endSegment(segment, state);
    }
  }
}

/**
 * Carry the scope past a segment. An operator other than `&&` ends a
 * conditional `cd`'s chain; `||` makes the rest of its and-or list
 * conditional, and a list ends at `;`, `&`, `)` or a line break.
 */
function endSegment(segment: ShellSegment, state: ScanState): void {
  state.compoundDepth = Math.max(
    0,
    state.compoundDepth + compoundDelta(segment.words),
  );
  state.loops = state.loops.filter((loop) => loop.depth <= state.compoundDepth);
  const hold = state.holdDepth;
  // The compound command a `cd` was set in has closed, or a `case` branch
  // has ended: that `cd` may not have run.
  if (hold !== null && state.compoundDepth < hold) clearDirectory(state);
  const { after } = segment;
  if (after === undefined) return;
  if (hold !== null && CASE_BRANCH_ENDS.has(after)) clearDirectory(state);
  if (state.chainCwd && after !== '&&') clearDirectory(state);
  if (after === '||') state.listHadOr = true;
  else if (!CONTINUES_LIST.has(after)) state.listHadOr = false;
  state.before = after;
}

/** The directory is no longer known. */
function clearDirectory(state: ScanState): void {
  state.cwd = null;
  state.cwdFromCommand = false;
  state.chainCwd = false;
  state.holdDepth = null;
}

/**
 * `else` or `elif` at the depth a `cd` holds at starts a branch that `cd`
 * did not run on.
 */
function endHoldAtBranch(segment: ShellSegment, state: ScanState): void {
  if (state.holdDepth !== state.compoundDepth) return;
  const leading = leadingReservedWords(segment.words);
  if (leading.includes('else') || leading.includes('elif')) {
    clearDirectory(state);
  }
}

const LOOP_OPENERS: ReadonlySet<string> = new Set([
  'while',
  'until',
  'for',
  'select',
]);

/** Note each loop a segment opens, at the depth inside it. */
function openLoops(segment: ShellSegment, state: ScanState): void {
  let depth = state.compoundDepth;
  for (const word of leadingReservedWords(segment.words)) {
    if (COMPOUND_OPENERS.has(word)) depth++;
    if (COMPOUND_CLOSERS.has(word)) depth--;
    if (LOOP_OPENERS.has(word)) {
      state.loops.push({ depth, firstTarget: state.targets.length });
    }
  }
}

const LOOP_REASON =
  'a loop changes directory, so a later pass may run the command from another directory';

/**
 * A `cd` inside a loop: on the next pass every command of the loop runs
 * from wherever it left the shell. Targets the loop recorded that depend on
 * the directory become unattributed, and the directory is unknown.
 */
function leaveLoopDirectory(state: ScanState): void {
  const [outermost] = state.loops;
  if (!outermost) return;
  for (
    let index = outermost.firstTarget;
    index < state.targets.length;
    index++
  ) {
    const target = state.targets[index];
    if (!target.unattributed && !namesItsRepository(target)) {
      state.targets[index] = { ...target, unattributed: LOOP_REASON };
    }
  }
  clearDirectory(state);
}

/** True when a target names its repository whatever directory it runs in. */
function namesItsRepository(target: MutationTarget): boolean {
  if (!target.repository) return false;
  return (
    parseGitRemote(target.repository) !== null ||
    target.explicitGhRepository === true
  );
}

/** Operators that keep an and-or list going. */
const CONTINUES_LIST: ReadonlySet<string> = new Set(['&&', '|', '|&', '(']);

const COMPOUND_OPENERS: ReadonlySet<string> = new Set([
  'if',
  'while',
  'until',
  'for',
  'case',
  'select',
  '{',
]);
const COMPOUND_CLOSERS: ReadonlySet<string> = new Set([
  'fi',
  'done',
  'esac',
  '}',
]);
/** Reserved words that may sit among the openers at a segment's start. */
const LEADING_RESERVED: ReadonlySet<string> = new Set([
  'then',
  'do',
  'else',
  'elif',
  '!',
  'time',
  '-p',
  'coproc',
]);

/** The reserved words a segment starts with. */
function leadingReservedWords(words: string[]): string[] {
  const leading: string[] = [];
  for (const word of words) {
    const reserved =
      COMPOUND_OPENERS.has(word) ||
      COMPOUND_CLOSERS.has(word) ||
      LEADING_RESERVED.has(word);
    if (!reserved) break;
    leading.push(word);
  }
  return leading;
}

/** How many compound commands a segment opens, less how many it closes. */
function compoundDelta(words: string[]): number {
  let delta = 0;
  for (const word of leadingReservedWords(words)) {
    if (COMPOUND_OPENERS.has(word)) delta++;
    if (COMPOUND_CLOSERS.has(word)) delta--;
  }
  return delta;
}

/**
 * Where the shell stands after a segment's `cd`. It holds for the rest of the
 * command only when the `cd` runs for certain in this shell. One after `&&`
 * holds through the `&&` chain that follows it; one inside a compound
 * command, until that command closes or changes branch. One in a pipeline,
 * the background, a coprocess, a command that defines functions, or after a
 * `||` leaves the directory unknown.
 */
function applyDirectory(
  segment: ShellSegment,
  directory: { cwd: string | null; absolute: boolean },
  state: ScanState,
): void {
  const leading = leadingReservedWords(segment.words);
  const detached =
    segment.pipeline ||
    segment.after === '&' ||
    leading.includes('coproc') ||
    state.definesFunction ||
    state.listHadOr;
  if (detached || directory.cwd === null) {
    clearDirectory(state);
    return;
  }
  state.cwdFromCommand = directory.absolute || state.cwdFromCommand;
  state.cwd = directory.cwd;
  // After `&&` the `cd` holds through its chain; inside a compound command,
  // until that command closes or changes branch.
  const depth =
    state.compoundDepth +
    leading.filter((word) => COMPOUND_OPENERS.has(word)).length;
  if (state.before === '&&') state.chainCwd = true;
  else state.holdDepth = depth > 0 ? depth : null;
}

/** One segment of `scanSegments`: its target, and its effect on the scope. */
function scanSegment(segment: ShellSegment, state: ScanState): void {
  const { words } = segment;
  const commitsChangedBefore = state.commitsChanged;
  const target = segmentTarget(words, state);
  if (target) state.targets.push(target);
  state.configChanged = gitConfigWriteReason(words) ?? state.configChanged;
  const git = parseGitCommand(words);
  if (git) {
    const moved = applyChdirs(git.chdirs, state.cwd, state.directoryWork);
    if (git.subcommand === 'commit') {
      // Multiple worktrees or a redirected git directory cannot be reported
      // as one HEAD. Never pair the session's HEAD with another remote.
      state.commitCwd =
        git.redirected ||
        (state.commitCwd !== undefined && state.commitCwd !== moved.cwd)
          ? null
          : moved.cwd;
    }
    if (moved.cwd !== null) state.fallbackCwd = moved.cwd;
    if (changesCommitsInGitCommand(git)) markCommitsChanged(state);
  }
  if (segment.nested) scanNested(segment, state);
  // A command substitution inside a `git push` segment runs before the push.
  if (target?.pushArgs && state.commitsChanged && !commitsChangedBefore) {
    target.commitsChangeFirst = true;
  }
  const directory = applyDirectoryChange(
    words,
    state.cwd,
    state.cdpath,
    state.directoryWork,
  );
  if (directory) applyDirectory(segment, directory, state);
  if (directory && state.loops.length > 0) leaveLoopDirectory(state);
}

/**
 * A segment's nested scripts, scanned in a saved scope. A directory change in
 * them does not survive a subshell. Under `eval` it does, but a command
 * substitution in the same segment is still a subshell, so a change there
 * leaves the directory unknown.
 */
function scanNested(segment: ShellSegment, state: ScanState): void {
  const saved = { cwd: state.cwd, fromCommand: state.cwdFromCommand };
  // A nested script is a list of its own: its operators start afresh.
  const outer = {
    before: state.before,
    listHadOr: state.listHadOr,
    chainCwd: state.chainCwd,
    holdDepth: state.holdDepth,
    compoundDepth: state.compoundDepth,
    loops: state.loops,
  };
  Object.assign(state, {
    before: undefined,
    listHadOr: false,
    chainCwd: false,
    holdDepth: null,
    compoundDepth: 0,
    loops: [],
  });
  scanSegments(segment.nested ?? [], state);
  Object.assign(state, outer);
  // An `eval` of text known only at run time may `cd` anywhere.
  const runtime = segment.words.some((word) => /[$`]/.test(word));
  if (segment.inline && (state.cwd !== saved.cwd || runtime)) {
    if (state.loops.length > 0) leaveLoopDirectory(state);
    state.cwd = null;
    state.cwdFromCommand = false;
    return;
  }
  state.cwd = saved.cwd;
  state.cwdFromCommand = saved.fromCommand;
}

const UNMATCHED_MUTATION =
  'Spellguard found a push or pull request in the command but could not tell which repository it writes to';

/** Why a command whose targets need more than `MAX_GIT_LOOKUPS` is unattributed. */
const TOO_MANY_LOOKUPS =
  'it pushes to more repositories than Spellguard checks in one command';

/** Why a command the parser cannot read is unattributed. */
const UNREADABLE_REASONS = {
  syntax:
    'the command could not be parsed as a shell command (an unterminated quote or substitution)',
  'too-deep':
    'it nests shells, eval or command substitutions more than three levels deep, which Spellguard does not follow',
} as const;

function scanCommand(command: string, sessionCwd: string): ScannedCommand {
  const tokenized = tokenizeShellCommandDetailed(command);
  if (tokenized.failure) {
    return {
      targets: [],
      fallbackCwd: sessionCwd,
      unattributed: UNREADABLE_REASONS[tokenized.failure],
    };
  }
  const { segments } = tokenized;
  const assigned = assignedNames(segments);
  const functions = definesFunction(segments);
  const state: ScanState = {
    targets: [],
    // A function's body runs where it is called, so where any part of the
    // command runs is not known from the text.
    cwd: functions ? null : sessionCwd,
    cwdFromCommand: false,
    fallbackCwd: sessionCwd,
    assigned,
    commitsChanged: false,
    chainCwd: false,
    holdDepth: null,
    listHadOr: false,
    compoundDepth: 0,
    loops: [],
    cdpath: assigned.has('CDPATH') || Boolean(process.env.CDPATH),
    definesFunction: functions,
    directoryWork: { left: DIRECTORY_WORK_BUDGET },
  };
  scanSegments(segments, state);
  return {
    targets: state.targets,
    fallbackCwd: state.fallbackCwd,
    commitCwd: state.commitCwd,
    unattributed: unresolvedMutationReason(segments, command) ?? undefined,
  };
}

export function commitWorktree(command: string, cwd: string): string | null {
  const scan = scanCommand(command, cwd);
  return scan.commitCwd ?? null;
}

/**
 * The attribution of a command that has no mutation target. Backstop: the
 * parser and the scan read the same segments, so they should agree. If the
 * parser still sees a push or a pull request, any drift between them fails
 * closed instead of checking the session's own repository.
 */
function noTargetAttribution(
  args: string[],
  exec: GitExec,
  fallbackCwd: string,
): CommandGithubAttribution {
  const command = args.join(' ');
  if (detectGitOps(command).has('push') || detectGhPrCreate(command)) {
    return { targets: { state: 'unattributed', reason: UNMATCHED_MUTATION } };
  }
  return {
    targets: { state: 'no-mutation' },
    remoteUrl: remoteUrlForCwd(gitLookups(exec), fallbackCwd),
  };
}

/**
 * Why the push secret scan can't list a push's commits before the command
 * runs (#2277): the command makes, moves or rewrites commits before the push,
 * or the directory the push runs in is not known from the command text.
 */
export type UnscannablePush = 'commits_change_first' | 'directory_unknown';

/** One `git push` of a command: where it runs, its words and its remote. */
export interface CommandGithubPush {
  /** Null when the command text does not say. */
  cwd: string | null;
  /** The push's words after `push`. */
  args: string[];
  remoteUrl: string;
  /** Set when the scan can't list what this push sends. */
  unscannable?: UnscannablePush;
}

/**
 * Git subcommands that make, move or rewrite commits or the refs a push
 * reads. A push after one of them in the same command sends commits that
 * don't exist yet when the PreToolUse hook lists them.
 */
const COMMIT_CHANGING_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'am',
  'checkout',
  'cherry-pick',
  'commit',
  'commit-tree',
  'fast-import',
  'filter-branch',
  'merge',
  'pull',
  'rebase',
  'reset',
  'revert',
  'switch',
  'symbolic-ref',
  'update-ref',
]);

/** `git branch` and `git tag` change refs only when they name one. */
const NAMING_SUBCOMMANDS: ReadonlySet<string> = new Set(['branch', 'tag']);

function changesCommitsInGitCommand(
  git: NonNullable<ReturnType<typeof parseGitCommand>>,
): boolean {
  if (!git.subcommand || git.subcommand === 'push') return false;
  return (
    COMMIT_CHANGING_SUBCOMMANDS.has(git.subcommand) ||
    (NAMING_SUBCOMMANDS.has(git.subcommand) &&
      git.args.some((arg) => !arg.startsWith('-')))
  );
}

/**
 * Record that commits or refs changed; inside a loop, any earlier push in the
 * same loop will also see those changes on the next iteration.
 */
function markCommitsChanged(state: ScanState): void {
  state.commitsChanged = true;
  const [outermost] = state.loops;
  if (!outermost) return;
  for (
    let index = outermost.firstTarget;
    index < state.targets.length;
    index++
  ) {
    const target = state.targets[index];
    if (target.pushArgs) target.commitsChangeFirst = true;
  }
}

/** The GitHub attribution of one tool call: its targets and its observation remote. */
export interface CommandGithubAttribution {
  targets: CommandGithubTargets;
  /** Remote URL an observation is attributed to, when there is one. */
  remoteUrl?: string;
  /**
   * Each `git push` of a resolved command, in order, for the push secret scan
   * (#2277). Absent unless `targets` is `resolved`.
   */
  pushes?: CommandGithubPush[];
}

/**
 * Resolve every GitHub repository this command would mutate, plus the remote an
 * observation is attributed to.
 *
 * `unattributed` carries a reason the caller surfaces verbatim; it never means
 * a credential is missing.
 */
export function attributeCommandGithubTargets(
  toolName: string,
  args: string[],
  cwd: string,
  exec: GitExec,
): CommandGithubAttribution {
  // Any host's shell tool, not only the one named `Bash` (#2073). A tool that
  // carries no command (Edit, Write, …) mutates nothing and spawns no git.
  if (!isShellCommandTool(toolName) || args.length === 0) {
    return { targets: { state: 'no-mutation' } };
  }
  const scanned = scanCommand(args.join(' '), cwd);
  if (scanned.unattributed) {
    return { targets: { state: 'unattributed', reason: scanned.unattributed } };
  }
  if (scanned.targets.length === 0) {
    return noTargetAttribution(args, exec, scanned.fallbackCwd);
  }

  const git = gitLookups(exec);
  const remoteUrls: string[] = [];
  const pushes: CommandGithubPush[] = [];
  const seen = new Set<string>();
  for (const target of scanned.targets) {
    if (target.unattributed) {
      return {
        targets: { state: 'unattributed', reason: target.unattributed },
      };
    }
    const url = target.repository
      ? repositoryToUrl(git, target.cwd, {
          repository: target.repository,
          explicitGhRepository: target.explicitGhRepository,
        })
      : target.cwd === null
        ? undefined
        : remoteUrlForCwd(git, target.cwd);
    if (!url) {
      return {
        targets: {
          state: 'unattributed',
          reason: git.refused
            ? TOO_MANY_LOOKUPS
            : target.cwd === null
              ? 'the directory the GitHub command runs in could not be determined from the command text'
              : `no push remote could be resolved for ${target.repository ? `"${target.repository}" in ` : ''}${target.cwd}`,
        },
      };
    }
    if (!seen.has(url)) {
      seen.add(url);
      remoteUrls.push(url);
    }
    if (target.pushArgs) {
      const unscannable: UnscannablePush | undefined =
        target.cwd === null
          ? 'directory_unknown'
          : target.commitsChangeFirst
            ? 'commits_change_first'
            : undefined;
      pushes.push({
        cwd: target.cwd,
        args: target.pushArgs,
        remoteUrl: url,
        ...(unscannable ? { unscannable } : {}),
      });
    }
  }
  return {
    targets: { state: 'resolved', remoteUrls },
    remoteUrl: remoteUrls[0],
    pushes,
  };
}

/**
 * True when the command pushes or opens a pull request: any operation in it,
 * not only the one the gate ranks first (`git checkout -b x && gh pr create`
 * opens a pull request too).
 */
export function commandMutatesGithub(args: string[]): boolean {
  const command = args.join(' ');
  return detectGitOps(command).has('push') || detectGhPrCreate(command);
}

/** Targets only — see `attributeCommandGithubTargets`. */
export function resolveCommandGithubTargets(
  toolName: string,
  args: string[],
  cwd: string,
  exec: GitExec,
): CommandGithubTargets {
  return attributeCommandGithubTargets(toolName, args, cwd, exec).targets;
}

/**
 * Whether EVERY mutation target can be resolved without the session cwd. Codex
 * does not always supply the execution directory, and the session directory is
 * not a reliable stand-in for it.
 */
export function hasExplicitGithubMutationTarget(
  args: string[],
  cwd: string,
): boolean {
  const scanned = scanCommand(args.join(' '), cwd);
  if (scanned.unattributed || scanned.targets.length === 0) return false;
  return scanned.targets.every((target) => {
    if (target.unattributed) return false;
    if (target.absoluteCwd) return true;
    if (!target.repository) return false;
    if (parseGitRemote(target.repository)) return true;
    return (
      target.explicitGhRepository === true &&
      /^[^/\s]+\/[^/\s]+$/.test(target.repository)
    );
  });
}

/**
 * The remote URL an observation is attributed to: the first resolved mutation
 * target, or the repository the command is standing in when it mutates nothing.
 */
export function resolveCommandGithubRemote(
  toolName: string,
  args: string[],
  cwd: string,
  exec: GitExec,
): string | undefined {
  return attributeCommandGithubTargets(toolName, args, cwd, exec).remoteUrl;
}
