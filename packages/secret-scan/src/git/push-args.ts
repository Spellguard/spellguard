// SPDX-License-Identifier: Apache-2.0

/**
 * What a `git push` command's arguments say about which commits it sends
 * (internal design notes, section 2, "How the outgoing commits are
 * found"). Pure: it reads words, never the repository. `args` are the words
 * after `push`, as the plugin's command parser hands them over.
 *
 * Anything it can't read falls to the widest safe set, every local branch
 * and tag, so a reading error scans more, never less.
 */

/** One refspec's source, as the push names it. */
export type PushSource =
  /** A revision expression for one commit, such as a branch, `HEAD` or a SHA. */
  | { kind: 'expression'; expression: string }
  /** Every local branch and tag: a glob, or a word this parser can't read. */
  | { kind: 'widest' };

export interface PushArgs {
  /** The repository the push names: its first positional word or `--repo`. */
  repository?: string;
  /** Sources of the refspecs after the repository. Deletes add none. */
  sources: PushSource[];
  /** Whether any refspec was given, a delete included. */
  hasRefspecs: boolean;
  /** `--all` or `--branches`. */
  allBranches: boolean;
  /** `--mirror`. */
  mirror: boolean;
  /** `--tags`. */
  tags: boolean;
  /** `--delete` or `-d`: every refspec is a delete. */
  deleteRefs: boolean;
  /** `--dry-run` or `-n`: nothing is sent. */
  dryRun: boolean;
  /** Why a word was unreadable; the sources then include `widest`. */
  unreadable?: string;
}

/** git push's long options, to resolve git's unique-prefix abbreviations. */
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

/** Long options that take the next word as their value when given none inline. */
const LONG_WITH_SEPARATE_VALUE = new Set([
  '--push-option',
  '--receive-pack',
  '--exec',
  '--repo',
]);

/** Short options git push knows. `o` takes a value. */
const SHORT_FLAGS = new Set(['v', 'q', 'u', 'f', 'n', 'd', '4', '6']);

function longOption(name: string): string | undefined {
  if ((LONG_OPTIONS as readonly string[]).includes(name)) return name;
  const matches = LONG_OPTIONS.filter((option) => option.startsWith(name));
  return matches.length === 1 ? matches[0] : undefined;
}

/** What the options say, while the words are read. */
interface Reading {
  result: PushArgs;
  positionals: string[];
  unreadable?: string;
}

function markUnreadable(reading: Reading, why: string): void {
  reading.unreadable ??= why;
}

/** Long flags that set a field, by the name git resolves them to. */
const LONG_FLAGS: Record<string, (result: PushArgs) => void> = {
  '--all': (result) => {
    result.allBranches = true;
  },
  '--branches': (result) => {
    result.allBranches = true;
  },
  '--mirror': (result) => {
    result.mirror = true;
  },
  '--tags': (result) => {
    result.tags = true;
  },
  '--no-tags': (result) => {
    result.tags = false;
  },
  '--delete': (result) => {
    result.deleteRefs = true;
  },
  '--no-delete': (result) => {
    result.deleteRefs = false;
  },
  '--dry-run': (result) => {
    result.dryRun = true;
  },
  '--no-dry-run': (result) => {
    result.dryRun = false;
  },
};

/** Reads one long option; returns whether it took the next word. */
function readLongOption(
  reading: Reading,
  word: string,
  next: string | undefined,
): boolean {
  const equals = word.indexOf('=');
  const written = equals < 0 ? word : word.slice(0, equals);
  const inline = equals < 0 ? undefined : word.slice(equals + 1);
  const name = longOption(written);
  if (name === undefined) {
    markUnreadable(reading, `unknown option ${written}`);
    return false;
  }
  const takesNext = LONG_WITH_SEPARATE_VALUE.has(name) && inline === undefined;
  if (name === '--repo')
    reading.result.repository ??= takesNext ? next : inline;
  if (Object.hasOwn(LONG_FLAGS, name)) LONG_FLAGS[name](reading.result);
  return takesNext;
}

/**
 * Reads a short cluster, such as `-uf` or `-uo value`; returns whether it
 * took the next word. `-o` takes the rest of the cluster, or the next word.
 */
function readShortCluster(reading: Reading, word: string): boolean {
  const letters = word.slice(1);
  for (let at = 0; at < letters.length; at++) {
    const letter = letters[at];
    if (letter === 'o') return at === letters.length - 1;
    if (!SHORT_FLAGS.has(letter)) {
      markUnreadable(reading, `unknown option -${letter}`);
    } else if (letter === 'd') {
      reading.result.deleteRefs = true;
    } else if (letter === 'n') {
      reading.result.dryRun = true;
    }
  }
  return false;
}

/** Adds each refspec's source; `tag <name>` is two words. */
function readRefspecs(reading: Reading, words: readonly string[]): void {
  const { result } = reading;
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (word === 'tag') {
      const name = words[index + 1];
      index++;
      if (!name) markUnreadable(reading, '`tag` with no tag name');
      else if (!result.deleteRefs) {
        result.sources.push({
          kind: 'expression',
          expression: `refs/tags/${name}`,
        });
      }
      continue;
    }
    if (result.deleteRefs) continue;
    const source = refspecSource(word);
    if (source.kind === 'expression') result.sources.push(source);
    else if (source.kind === 'glob') markUnreadable(reading, 'a refspec glob');
  }
}

export function parsePushArgs(args: readonly string[]): PushArgs {
  const reading: Reading = {
    result: {
      sources: [],
      hasRefspecs: false,
      allBranches: false,
      mirror: false,
      tags: false,
      deleteRefs: false,
      dryRun: false,
    },
    positionals: [],
  };

  for (let index = 0; index < args.length; index++) {
    const word = args[index];
    if (word === '--') {
      reading.positionals.push(...args.slice(index + 1));
      break;
    }
    if (!word.startsWith('-') || word === '-') {
      reading.positionals.push(word);
    } else if (word.startsWith('--')) {
      if (readLongOption(reading, word, args[index + 1])) index++;
    } else if (readShortCluster(reading, word)) {
      index++;
    }
  }

  const { result, positionals } = reading;
  // git reads the first positional as the repository; `--repo` names it
  // only when no positional does.
  if (positionals.length > 0) result.repository = positionals[0];
  const refspecWords = positionals.slice(1);
  result.hasRefspecs = refspecWords.length > 0;
  readRefspecs(reading, refspecWords);

  if (reading.unreadable !== undefined) {
    result.unreadable = reading.unreadable;
    result.sources.push({ kind: 'widest' });
  }
  return result;
}

export type RefspecSource =
  | { kind: 'expression'; expression: string }
  /** `:dst`, which deletes. */
  | { kind: 'delete' }
  /** `^src`, which only narrows a glob, so leaving it out reads more. */
  | { kind: 'negative' }
  | { kind: 'glob' };

/**
 * One refspec's source: up to its last colon, as git splits it, without a
 * leading `+`, with `@` read as `HEAD`.
 */
export function refspecSource(refspec: string): RefspecSource {
  let spec = refspec.startsWith('+') ? refspec.slice(1) : refspec;
  if (spec.startsWith('^')) return { kind: 'negative' };
  // `:` (and `+:`) is git's "matching" refspec, pushing every matching branch,
  // not a delete (`:dst` with a non-empty destination deletes).
  if (spec === ':') return { kind: 'glob' };
  const colon = spec.lastIndexOf(':');
  if (colon >= 0) spec = spec.slice(0, colon);
  if (spec === '') return { kind: 'delete' };
  if (spec.includes('*')) return { kind: 'glob' };
  return { kind: 'expression', expression: spec === '@' ? 'HEAD' : spec };
}
