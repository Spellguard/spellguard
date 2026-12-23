// SPDX-License-Identifier: Apache-2.0

/**
 * Shell-aware git-command parsing.
 *
 * The first implementation substring-matched (`cmd.includes('git push')`), the
 * second split the raw string on `&&|;|\|` and anchored a regex at each piece.
 * Both read the command as TEXT. That is the defect behind #793: the separator
 * split runs BEFORE any quote handling, so it cuts inside single-quoted
 * arguments and heredoc bodies, and a `git push` that is only ever DATA —
 * a markdown table cell being written to a file, a script handed to
 * `tmux send-keys` — is classified as a real mutation. A doc mentioning two
 * pushes then looked like two mutation targets, attribution failed, and the
 * hook blocked a command that never touched GitHub while reporting a
 * credential problem that did not exist.
 *
 * So: TOKENIZE FIRST, then segment. `tokenizeShellCommand` walks the command
 * once, honouring quotes (including `$'…'`), backslash escapes, `#` comments,
 * `$(...)`/backtick substitution, redirections, heredoc bodies and subshell
 * parentheses, and emits a list of segments, each a list of expanded words.
 * Every classifier here — and the mutation-target resolver in
 * `github-command-target.ts`, which used to carry its own copy of the
 * separator regex — reads those segments, so both agree on what a command
 * actually runs.
 *
 * FAIL CLOSED WHEN THE TOKENIZER CANNOT PARSE. `tokenizeShellCommand` returns
 * `null` for a command it cannot read (an unterminated quote or substitution).
 * `null` means "I do not know what this runs", NEVER "nothing here": every
 * classifier below falls back to a cheap raw-text scan and answers
 * conservatively — `detectGitOp` returns the distinct `'unparseable'` op, which
 * the hook turns into an ATTRIBUTION block, and the two Bash-edit-capture
 * predicates return `true` so the capture skips rather than crediting foreign
 * content to the agent.
 *
 * Scope, deliberately: a word is inspected only in COMMAND POSITION, with
 * unwrapping for `sh|bash|zsh|dash|ksh -c <script>` (any flag cluster carrying
 * `c`, and `--` before the script) and `eval`, a few shells deep. A command
 * position the parser cannot resolve is not "no git here" (#2081): a program
 * named by a variable or substitution (`$g push`), a variable git subcommand,
 * or git under `xargs` with its subcommand on stdin makes a command that could
 * be a gated mutation answer `'unparseable'` (see `unresolvedMutationReason`).
 * A git mutation reached any other indirect way is not classified here and is
 * not meant to be. Command position does see through the common prefixes
 * (`command`, `exec`, `time`, `timeout N`, `nohup`, `sudo`, `env`, `xargs`)
 * and the reserved words that open a command (`{ …; }`, `!`, `if`/`then`/
 * `else`/`elif`, `do`, `while`/`until`); see `commandWordIndex` (#821). The
 * known non-classified class is interpreter-wrapped calls (`python -c`,
 * `node -e` and the like), which only the helper sees. This parser decides
 * what to OBSERVE and what to attribute a credential to; the Spellguard git
 * credential helper, which git itself invokes per (owner, repository), remains
 * the authoritative gate.
 */

export type GitOp =
  | 'push'
  | 'checkout_new_branch'
  | 'switch_new_branch'
  | 'commit'
  /**
   * The parser cannot tell what the command runs, and it may run a git
   * mutation: it could not be tokenized and its text mentions one, or a
   * segment's program or subcommand is only known at run time (#2081).
   */
  | 'unparseable'
  | null;

/** One `&&`/`||`/`;`/`|`/newline-delimited piece of a command, tokenized. */
export interface ShellSegment {
  /** Words in order, quotes removed, redirections and heredocs stripped. */
  words: string[];
  /**
   * Segments of a `sh -c <script>` / `eval` payload, tokenized one level deep.
   * They run in a subshell, so a directory change inside them does not escape.
   */
  nested?: ShellSegment[];
  /**
   * A subshell boundary rather than a command. `(` opens and `)` closes, and a
   * `cd` between them does not survive the closing paren.
   */
  subshell?: 'open' | 'close';
  /**
   * The nested scripts run in the current shell (`eval`), not a subshell, so
   * a directory change in them can persist.
   */
  inline?: boolean;
  /**
   * Part of a pipeline (`a | b`). Each part runs in a subshell, except the
   * last under `shopt -s lastpipe`, so whether a directory change in it
   * persists is not knowable from the text.
   */
  pipeline?: boolean;
  /**
   * The operator that ended the segment: `&&`, `||`, `;`, `;;`, `|`, `|&`,
   * `&`, `(`, `)` or a line break. Absent on the last segment of a script.
   */
  after?: string;
}

const WHITESPACE = /\s/;

interface PendingHeredoc {
  delimiter: string;
  stripTabs: boolean;
  /** An unquoted delimiter: the body's `$(…)` and backticks run. */
  expand: boolean;
  /** Index the segment that opened the heredoc has, or will have. */
  owner: number;
}

/**
 * Why a command could not be read: `syntax` (an unterminated quote or
 * substitution, which the shell itself would reject too) or `too-deep`
 * (valid, but nested past what the parser follows).
 */
export type TokenizeFailure = 'syntax' | 'too-deep';

export type TokenizeResult =
  | { segments: ShellSegment[]; failure?: undefined }
  | {
      segments?: undefined;
      failure: TokenizeFailure;
      /**
       * Where the text read cleanly up to: just past the last top-level line
       * break (and the heredoc bodies it ended) before the failure. The text
       * before it tokenizes on its own. Zero when no line did.
       */
      parsedUpTo?: number;
    };

/** Shells whose `-c <script>` payload is unwrapped. */
const SHELL_WRAPPERS = ['sh', 'bash', 'zsh', 'dash', 'ksh'];
/** The wrapped shells' long options that take a separate value word. */
const SHELL_LONG_VALUE_OPTIONS = new Set(['--rcfile', '--init-file']);
/**
 * How many levels deep a nested script (a `-c` payload, `eval`, a command
 * substitution) is followed. A command nested deeper is `too-deep`, and the
 * push gate fails closed on it rather than waving through whatever the
 * innermost level runs.
 */
const MAX_NESTED_SHELL_DEPTH = 3;

/**
 * The script a shell given `-c` runs, read the way the shells read their
 * options (#2081): `-c` may sit anywhere in a flag cluster (`-c`, `-lc`,
 * `-cl`, `-ec`, `-xc`), each `o` / `O` in a cluster takes the next word
 * (`-o pipefail`), `--` or a lone `-` ends the options, and the script is the
 * first word after them (`bash -c -- '…'`). Returns null when no `-c` is
 * given: the shell then runs a script file or stdin, which is not followed.
 */
function shellScriptPayload(
  words: string[],
  shellIndex: number,
): string | null {
  let commandFlag = false;
  let index = shellIndex + 1;
  while (index < words.length) {
    const word = words[index];
    if (word === '--' || word === '-') {
      index++;
      break;
    }
    const width = shellOptionWidth(word);
    if (width === 0) break;
    if (clusterHasFlag(word, 'c')) commandFlag = true;
    index += width;
  }
  const script = commandFlag ? words[index] : undefined;
  return script ?? scriptAfterCommandFlag(words, shellIndex);
}

/**
 * Short option clusters, read without backtracking. A pattern like
 * /^-[A-Za-z]*c[A-Za-z]*$/ takes time quadratic in the word's length, and this
 * parser runs in a PreToolUse hook with a 5-second timeout: one long enough
 * word timed the hook out, and the host then ran the command unchecked
 * (#2180). Each helper gives the same answer as the pattern it replaces.
 */
const SHORT_CLUSTER_RE = /^-[A-Za-z]+$/;
const LINE_TERMINATOR_RE = /[\n\r\u2028\u2029]/;

/**
 * True for a short-option cluster that carries `flag`: `-c`, `-lc`, `-cl`,
 * `-Oc` for `c`. Same as /^-[A-Za-z]*<flag>[A-Za-z]*$/.
 */
export function clusterHasFlag(word: string, flag: string): boolean {
  return SHORT_CLUSTER_RE.test(word) && word.includes(flag, 1);
}

/**
 * The text after `flag` in a short-option cluster, with the option's value
 * attached (`-Sgit push`, `-qcgit push`), or null when the word carries no
 * such flag. `last` takes the last `flag` among the letters after `-`, as the
 * greedy /^-[A-Za-z]*<flag>(.*)$/ does; `first` takes the first, as the lazy
 * /^-[A-Za-z]*?<flag>(.*)$/ does. Either pattern fails when the text after the
 * flag holds a line terminator, which `.` does not match, so this does too.
 */
export function clusterFlagValue(
  word: string,
  flag: string,
  which: 'first' | 'last',
): string | null {
  if (!word.startsWith('-')) return null;
  let end = 1;
  while (end < word.length && /[A-Za-z]/.test(word[end])) end++;
  const letters = word.slice(1, end);
  const at =
    which === 'last' ? letters.lastIndexOf(flag) : letters.indexOf(flag);
  if (at < 0) return null;
  const value = word.slice(at + 2);
  return LINE_TERMINATOR_RE.test(value) ? null : value;
}

/**
 * The word after the first `-…c` cluster, when the option walk above could
 * not place it: the shells differ on which options take a value (zsh's `-O`
 * takes none, bash's does) and on long options (`zsh --emulate sh -c …`).
 * Following that word errs toward reading a script, never away from one.
 */
function scriptAfterCommandFlag(
  words: string[],
  shellIndex: number,
): string | null {
  for (let index = shellIndex + 1; index < words.length; index++) {
    if (!clusterHasFlag(words[index], 'c')) continue;
    const next = words[index + 1] === '--' ? index + 2 : index + 1;
    return words[next] ?? null;
  }
  return null;
}

/** How many words a shell option spans; 0 when the word is not an option. */
function shellOptionWidth(word: string): number {
  if (SHELL_LONG_VALUE_OPTIONS.has(word)) return 2;
  if (word.startsWith('--')) return 1;
  if (!/^[-+][A-Za-z]+$/.test(word)) return 0;
  // Each `o` / `O` in a cluster takes the next word: `-o pipefail`.
  return 1 + (word.match(/[oO]/g)?.length ?? 0);
}

/**
 * The script a segment hands to something that runs it, if any: `sh -c …`,
 * `eval …`, `env -S '…'`, `find … -exec … ;`, `git submodule foreach '…'`
 * and `flock <file> -c '…'`.
 */
function nestedShellPayload(words: string[]): string | null {
  for (const shell of SHELL_WRAPPERS) {
    const shellIndex = commandWordIndex(words, shell);
    if (shellIndex >= 0) return shellScriptPayload(words, shellIndex);
  }
  const evalIndex = commandWordIndex(words, 'eval');
  if (evalIndex >= 0 && words.length > evalIndex + 1) {
    // `eval` concatenates its arguments and runs the result as one command.
    return words.slice(evalIndex + 1).join(' ');
  }
  return (
    envSplitStringPayload(words) ??
    findExecPayload(words) ??
    submoduleForeachPayload(words) ??
    flockCommandPayload(words)
  );
}

const ENV_RUNNER: ReadonlySet<string> = new Set(['env']);

/**
 * Index of the first word among `names` in command position, walking past
 * assignments, reserved words and prefixes (`timeout 60 script -c …`,
 * `sudo su -c …`); -1 when the segment runs something else. Some runners
 * (`env`, `flock`) are prefixes themselves, so `commandPosition`, which
 * steps over them, cannot find them.
 */
function runnerIndex(words: string[], names: ReadonlySet<string>): number {
  let index = skipOpeners(words, 0);
  while (index < words.length) {
    if (names.has(commandName(words[index]) ?? '')) return index;
    const next = skipCommandPrefix(words, index);
    if (next === index || next < 0) return -1;
    index = skipOpeners(words, next);
  }
  return -1;
}

/** `env -S 'git push …' args`: env splits the string into the command. */
function envSplitStringPayload(words: string[]): string | null {
  const envIndex = runnerIndex(words, ENV_RUNNER);
  if (envIndex < 0) return null;
  const envValueOptions = PREFIX_VALUE_OPTIONS.get('env') ?? new Set();
  for (let index = envIndex + 1; index < words.length; index++) {
    const word = words[index];
    if (!word.startsWith('-')) return null;
    // `-S` alone, last in a cluster (`-vS`), or with its string attached.
    const clustered = clusterFlagValue(word, 'S', 'last');
    const long =
      clustered === null ? /^--split-string(?:=(.*))?$/.exec(word) : null;
    if (clustered !== null || long) {
      const value = clustered ?? long?.[1];
      const rest = words.slice(index + 1);
      return value ? [value, ...rest].join(' ') : rest.join(' ') || null;
    }
    // `-u NAME`, `-C DIR`: skip the value too.
    if (takesValue(word, envValueOptions)) index++;
  }
  return null;
}

/** `find … -exec cmd … ;` (and `-execdir`, `-ok`, `-okdir`). */
function findExecPayload(words: string[]): string | null {
  const findIndex = commandWordIndex(words, 'find');
  if (findIndex < 0) return null;
  const commands: string[] = [];
  for (let index = findIndex + 1; index < words.length; index++) {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(words[index])) continue;
    const start = index + 1;
    let end = start;
    while (end < words.length && words[end] !== ';' && words[end] !== '+') {
      end++;
    }
    // find runs these words as argv, not as a script: quote each one.
    const argv = words
      .slice(start, end)
      .map((word) => word.replaceAll('{}', '$FIND_PATH'));
    commands.push(argv.map(shellQuote).join(' '));
    index = end;
  }
  return commands.length > 0 ? commands.join('; ') : null;
}

/** A word as a single-quoted shell word. */
function shellQuote(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`;
}

/** `git submodule foreach [--recursive] '<command>'` runs it in each one. */
function submoduleForeachPayload(words: string[]): string | null {
  const git = parseGitCommand(words);
  if (git?.subcommand !== 'submodule' || git.args[0] !== 'foreach') {
    return null;
  }
  const rest = git.args.slice(1).filter((arg) => !arg.startsWith('--'));
  if (rest.length === 0) return null;
  // One argument is a shell command; several are run as argv, unquoted.
  return rest.length === 1 ? rest[0] : rest.map(shellQuote).join(' ');
}

/**
 * Programs that run a command string given with `-c` / `--command`: `flock
 * <file> -c '…'`, `su -c '…'`, `runuser -c '…'`, `script -qc '…' <file>`.
 */
const COMMAND_STRING_RUNNERS: ReadonlySet<string> = new Set([
  'flock',
  'su',
  'runuser',
  'script',
]);

function flockCommandPayload(words: string[]): string | null {
  const runner = runnerIndex(words, COMMAND_STRING_RUNNERS);
  if (runner < 0) return null;
  for (let index = runner + 1; index < words.length; index++) {
    const word = words[index];
    if (word === '--command') return words[index + 1] ?? null;
    if (word.startsWith('--command=')) return word.slice('--command='.length);
    // `-c`, last in a cluster (`-qc`), or with the command attached.
    const short = clusterFlagValue(word, 'c', 'first');
    if (short !== null) return short || (words[index + 1] ?? null);
  }
  return null;
}

/**
 * Tokenize a shell command into separator-delimited segments of words.
 *
 * Returns `null` when the command cannot be tokenized. Callers must treat
 * `null` as "I do not know what this runs" and fail closed;
 * `tokenizeShellCommandDetailed` says why.
 */
export function tokenizeShellCommand(command: string): ShellSegment[] | null {
  return tokenizeShellCommandDetailed(command).segments ?? null;
}

/**
 * `tokenizeShellCommand`, with the reason a command could not be read.
 *
 * Nested scripts are followed as segments of the segment that runs them: a
 * `-c` / `eval` payload (see `nestedShellPayload`) and every command
 * substitution, `$(…)`, backticks, `<(…)` and `>(…)`, in or out of double
 * quotes and in the body of an unquoted heredoc. They run, so a push inside
 * one is a push (#2081). `depth` is internal: nesting is followed
 * `MAX_NESTED_SHELL_DEPTH` levels deep, and one more is `too-deep`.
 */
export function tokenizeShellCommandDetailed(
  command: string,
  depth = 0,
): TokenizeResult {
  if (typeof command !== 'string') return { failure: 'syntax' };

  const segments: ShellSegment[] = [];
  let words: string[] = [];
  let scripts: string[] = [];
  /** Here-strings given to the segment being read (`sh <<< '…'`). */
  let hereStrings: string[] = [];
  /** The next segment with words follows a `|`. */
  let pipedInto = false;
  /** The next word is a `case` pattern, which holds no subscript. */
  let casePattern = false;
  /** Just past the last top-level line break read cleanly. */
  let cleanLineEnd = 0;
  let current = '';
  let started = false;
  /**
   * Every word of the segment so far opens a command (a reserved word, or a
   * word `((` may follow), kept as words are added: re-checking the whole list
   * at every word start was quadratic on `{ { { …` (#2180).
   */
  let wordsOpenCommand = true;
  let failure: TokenizeFailure | null = null;
  const heredocs: PendingHeredoc[] = [];
  let index = 0;

  const fail = (reason: TokenizeFailure): void => {
    if (failure !== 'too-deep') failure = reason;
  };
  /** Tokenize nested scripts one level down, or record why they can't be. */
  const followNested = (bodies: string[]): ShellSegment[] => {
    const nested: ShellSegment[] = [];
    for (const body of bodies) {
      if (depth >= MAX_NESTED_SHELL_DEPTH) {
        fail('too-deep');
        continue;
      }
      const inner = tokenizeShellCommandDetailed(body, depth + 1);
      if (inner.failure) fail(inner.failure);
      else nested.push(...inner.segments);
    }
    return nested;
  };
  const flushWord = (): void => {
    if (!started) return;
    words.push(current);
    wordsOpenCommand &&=
      OPENING_RESERVED_WORDS.has(current) || ARITHMETIC_LEADERS.has(current);
    current = '';
    started = false;
  };
  const flushSegment = (): void => {
    flushWord();
    casePattern = nextIsCasePattern(words, casePattern);
    const segment: ShellSegment = { words };
    const payload = nestedShellPayload(words);
    // A shell reading its script from stdin runs a here-string given to it.
    const fed = segmentShellReadsStdin(words) ? hereStrings : [];
    const nested = followNested([
      ...scripts,
      ...fed,
      ...(payload === null ? [] : [payload]),
    ]);
    if (nested.length > 0) segment.nested = nested;
    if (payload !== null && commandWordIndex(words, 'eval') >= 0) {
      segment.inline = true;
    }
    // A line break after `|` continues the pipeline, so the mark waits for a
    // segment with words.
    if (pipedInto && words.length > 0) {
      segment.pipeline = true;
      pipedInto = false;
    }
    segments.push(segment);
    words = [];
    wordsOpenCommand = true;
    scripts = [];
    hereStrings = [];
  };
  const append = (value: string): void => {
    current += value;
    started = true;
  };
  /** At a `|`, the segment just flushed writes into a pipe and the next reads it. */
  const noteSeparator = (separator: string): void => {
    const ended = segments[segments.length - 1];
    if (ended) ended.after = separator;
    // A `case` pattern follows `;;` and ends at its `)`.
    if (CASE_BRANCH_ENDS.has(separator)) casePattern = true;
    if (separator === ')') casePattern = false;
    if (separator !== '|' && separator !== '|&') return;
    if (ended) ended.pipeline = true;
    pipedInto = true;
  };
  /** Closers of the bracketed spans open in the word being read. */
  const expansions: string[] = [];
  /** Inside `${…}`, `$[…]`, an assignment's `[…]` subscript or an extglob
   * `@(…)`, bash reads to the matching closer as part of the word: a `<<`, a
   * blank or a line break there is not syntax. Returns the index past what
   * was read, or null when no span is open, or a quote, an escape or a
   * substitution starts, which is read as usual (a substitution runs). */
  const readExpansion = (at: number): number | null => {
    const inside = expansions[expansions.length - 1];
    const opened = expansionOpener(command, at, {
      current,
      words,
      inside,
      inCase: casePattern,
    });
    if (opened) {
      expansions.push(opened.closer);
      append(command.slice(at, opened.next));
      return opened.next;
    }
    if (inside === undefined || readsOnItsOwn(command, at)) return null;
    if (command[at] === inside) expansions.pop();
    append(command[at]);
    return at + 1;
  };

  /** Read one word starting at `from`, for heredoc delimiters and redirection
   * targets. Returns the expanded value, the index just past it, and whether
   * any of it was quoted or escaped. */
  const readWord = (from: number) => readShellWord(command, from);

  /** Follow an unquoted heredoc body's substitutions as nested scripts of the
   * segment that opened it. */
  const followHeredocSubstitutions = (
    doc: PendingHeredoc,
    body: string,
  ): void => {
    const substitutions = substitutionBodies(body);
    if (substitutions === null) {
      fail('syntax');
      return;
    }
    const owner = segments[doc.owner];
    if (owner) attachNested(owner, followNested(substitutions));
  };

  /** A heredoc fed to a shell reading stdin is its script; otherwise only an
   * unquoted body's substitutions run. A body that never meets its delimiter
   * is read as a script too: it may not be a heredoc at all, when the `<<`
   * is a shift bash reads in a form this parser does not know. */
  const followHeredoc = (
    doc: PendingHeredoc,
    body: string,
    terminated: boolean,
  ): void => {
    const owner = segments[doc.owner];
    if (owner && (!terminated || segmentShellReadsStdin(owner.words))) {
      attachNested(owner, followNested([body]));
    } else if (doc.expand) {
      followHeredocSubstitutions(doc, body);
    }
  };

  /** Read a redirection's target, or a heredoc's delimiter. Returns the index
   * past it, or null on a syntax error. A target's substitutions run, and a
   * here-string is kept for a shell that reads it as its script. */
  const readRedirectionTarget = (
    redirection: RedirectionScan,
  ): number | null => {
    if (redirection.heredoc) {
      const delimiter = readWord(redirection.next);
      const text = command.slice(redirection.next, delimiter?.next);
      if (!delimiter || expandingDelimiter(text)) return null;
      heredocs.push({
        delimiter: delimiter.value,
        stripTabs: redirection.stripTabs,
        expand: !delimiter.quoted,
        owner: segments.length,
      });
      return delimiter.next;
    }
    const target = readWord(redirection.next);
    if (!target) return null;
    const targetScripts = substitutionBodies(
      command.slice(redirection.next, target.next),
    );
    if (targetScripts === null) return null;
    scripts.push(...targetScripts);
    if (redirection.hereString) hereStrings.push(target.value);
    return target.next;
  };

  /** An arithmetic command `(( … ))` starting a segment at `at`: its `<<` is
   * a shift, not a heredoc. Its contents are followed as a nested script,
   * which also covers `((cmd))` written as nested subshells. Returns the index
   * past it, or null when none starts at `at`. */
  const readArithmeticCommand = (
    at: number,
  ): number | 'unterminated' | null => {
    // `((` opens an arithmetic command at the start of a command, after a
    // reserved word (`if ((`, `while ((`, `! ((`, `time ((`, `coproc ((`),
    // and in `for ((`.
    if (started || !wordsOpenCommand || !command.startsWith('((', at)) {
      return null;
    }
    const end = matchingParenthesis(command, at, true);
    if (end < 0) return 'unterminated';
    // bash reads the contents as if double-quoted, so their substitutions
    // run whatever quotes surround them.
    const substitutions = substitutionBodies(command.slice(at + 2, end - 1));
    if (substitutions === null) return 'unterminated';
    scripts.push(command.slice(at + 1, end), ...substitutions);
    return end + 1;
  };

  /** A command substitution or an arithmetic command at `at`, read whole.
   * A substitution's word keeps its raw text, so its value reads as only
   * known at run time; the body runs, so it is followed as a nested script.
   * Returns the index past it, or null when neither starts at `at`. */
  const readEmbedded = (at: number): number | 'unterminated' | null => {
    const arithmetic = readArithmeticCommand(at);
    if (arithmetic !== null) return arithmetic;
    const substitution = scanSubstitution(command, at);
    if (substitution === 'unterminated' || substitution === null) {
      return substitution;
    }
    append(command.slice(at, substitution.next));
    scripts.push(...substitution.bodies);
    return substitution.next;
  };

  /** Consume the body of every heredoc opened on the line just ended. An
   * unquoted delimiter's body runs its substitutions; they belong to the
   * segment that opened the heredoc. */
  const consumeHeredocBodies = (from: number): number => {
    let cursor = from;
    while (heredocs.length > 0) {
      const doc = heredocs.shift();
      if (!doc) break;
      const read = readHeredocBody(command, doc, cursor);
      cursor = read.next;
      followHeredoc(doc, read.body, read.terminated);
    }
    return cursor;
  };

  /** A line break ends the segment, then the heredoc bodies opened on its
   * line are read. Null when no line break is at `at`. */
  const readLineBreak = (at: number): number | null => {
    if (command[at] !== '\n') return null;
    flushSegment();
    noteSeparator('\n');
    const next = consumeHeredocBodies(at + 1);
    if (failure === null) cleanLineEnd = next;
    return next;
  };
  const failedHere = (): TokenizeResult => ({
    failure: 'syntax',
    parsedUpTo: cleanLineEnd,
  });
  const finish = (): TokenizeResult => {
    // bash reads an open `${`, `$[`, subscript or extglob to the end, and
    // fails there.
    if (expansions.length > 0) return failedHere();
    return failure ? { failure, parsedUpTo: cleanLineEnd } : { segments };
  };

  while (index < command.length && failure !== 'syntax') {
    const char = command[index];

    const early = readExpansion(index) ?? readLineBreak(index);
    if (early !== null) {
      index = early;
      continue;
    }

    // `#` begins a comment only at the start of a word. Everything to the end
    // of the line is DATA — including any quote or `$(` in it, which is why a
    // trailing `# it's done` used to make the whole command unreadable.
    if (char === '#' && !started) {
      const end = command.indexOf('\n', index);
      index = end < 0 ? command.length : end;
      continue;
    }

    if (char === '\\') {
      if (index + 1 >= command.length) return failedHere();
      // A backslash-newline is a line continuation, not a word character.
      if (command[index + 1] === '\n') {
        index += 2;
        continue;
      }
      append(command[index + 1]);
      index += 2;
      continue;
    }

    if (char === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) return failedHere();
      append(command.slice(index + 1, end));
      index = end + 1;
      continue;
    }

    if (char === '"') {
      const scanned = scanDoubleQuoted(command, index);
      if (!scanned) return failedHere();
      append(scanned.value);
      scripts.push(...scanned.substitutions);
      index = scanned.next;
      continue;
    }

    // ANSI-C quoting: `$'it\'s'` is ONE word whose inner `\'` is a literal
    // quote, not a terminator, and whose escapes are decoded (`\x67` is `g`).
    if (char === '$' && command[index + 1] === "'") {
      const scanned = scanDollarQuoted(command, index + 1);
      if (!scanned) return failedHere();
      append(scanned.value);
      index = scanned.next;
      continue;
    }

    const embedded = readEmbedded(index);
    if (embedded === 'unterminated') return failedHere();
    if (embedded !== null) {
      index = embedded;
      continue;
    }

    const redirection = scanRedirection(command, index, current, started);
    if (redirection) {
      // A leading file-descriptor number (`2>&1`) belongs to the operator, not
      // to the word before it.
      if (redirection.consumedFdDigits) {
        current = current.slice(0, current.length - redirection.fdDigits);
        started = current.length > 0;
      }
      flushWord();
      const next = readRedirectionTarget(redirection);
      if (next === null) return failedHere();
      index = next;
      continue;
    }

    const separator = separatorAt(command, index);
    if (separator) {
      flushSegment();
      noteSeparator(separator);
      if (separator === '(' || separator === ')') {
        segments.push({
          words: [],
          subshell: separator === '(' ? 'open' : 'close',
        });
      }
      index += separator.length;
      continue;
    }

    if (WHITESPACE.test(char)) {
      flushWord();
      index++;
      continue;
    }

    append(char);
    index++;
  }

  flushSegment();
  return finish();
}

/**
 * A bracketed span bash reads as part of the word, opening at `at`: `${`,
 * `$[`, an extglob `@(` `+(` `?(` `*(`, a `[` subscript in an assignment
 * word (`a[1 << 2]=x`), and a bracket nested in an open span of its kind.
 */
function expansionOpener(
  command: string,
  at: number,
  word: {
    current: string;
    words: string[];
    inside: string | undefined;
    inCase: boolean;
  },
): { closer: string; next: number } | null {
  const pair = command.slice(at, at + 2);
  const closer = SPAN_OPENERS.get(pair);
  if (closer && opensSpan(command, at, closer, word.inside)) {
    return { closer, next: at + 2 };
  }
  const char = command[at];
  const nests = NESTED_OPENERS.get(word.inside ?? '') === char;
  // bash reads no subscript in a `case` pattern.
  const subscript =
    char === '[' &&
    !word.inCase &&
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(word.current) &&
    word.words.every(precedesAssignment);
  return nests || subscript
    ? { closer: char === '[' ? ']' : ')', next: at + 1 }
    : null;
}

/**
 * Whether a span opener starts a span at `at`. bash reads an extglob only
 * outside other spans or inside another extglob, never in `${…}`, `$[…]` or
 * a subscript; and `name+()` defines a function, it is no pattern.
 */
function opensSpan(
  command: string,
  at: number,
  closer: string,
  inside: string | undefined,
): boolean {
  if (closer !== ')') return true;
  const outside = inside === undefined || inside === ')';
  return outside && !/^[ \t]*\)/.test(command.slice(at + 2, at + 64));
}

/** Words an assignment word may follow: assignments and opening reserved words. */
function precedesAssignment(word: string): boolean {
  return (
    ENV_ASSIGNMENT_RE.test(word) ||
    OPENING_RESERVED_WORDS.has(word) ||
    ARITHMETIC_LEADERS.has(word)
  );
}

/**
 * Whether the word after a flushed segment is a `case` pattern: after
 * `case WORD in`, and after `;;`, until the pattern's `)` or `esac`. `;;`
 * and `)` are noted where the separator is read.
 */
function nextIsCasePattern(words: string[], pattern: boolean): boolean {
  const start = words.findIndex((word) => !OPENING_RESERVED_WORDS.has(word));
  if (words[start] === 'esac') return false;
  // A pattern runs to its `)`, across `|` alternatives and line breaks.
  if (pattern) return true;
  // `case WORD in` starts the first pattern; a segment ending there, or at a
  // `|` between alternatives, leaves it open. Its `)` closes it.
  return words[start] === 'case' && words[start + 2] === 'in';
}

const SPAN_OPENERS: ReadonlyMap<string, string> = new Map([
  ['${', '}'],
  ['$[', ']'],
  ['@(', ')'],
  ['+(', ')'],
  ['?(', ')'],
  ['*(', ')'],
]);

/** Inside an open span, the bracket that nests another of its kind. */
const NESTED_OPENERS: ReadonlyMap<string, string> = new Map([
  [']', '['],
  [')', '('],
]);

/**
 * True when a quote, an escape, or a command or process substitution starts
 * at `at`: the tokenizer reads each of those whole, inside a span too.
 */
function readsOnItsOwn(command: string, at: number): boolean {
  const char = command[at];
  if (char === '`' || char === "'" || char === '"' || char === '\\') {
    return true;
  }
  const next = command[at + 1];
  return (
    (char === '$' && next === "'") || ('$<>'.includes(char) && next === '(')
  );
}

/**
 * For a `<<` heredoc operator at `at`, the index of the last character of
 * its delimiter line, so a scan resumes after the body: the body is data,
 * and an apostrophe or a parenthesis in it is not shell syntax. Returns `at`
 * itself plus one when no delimiter can be read (scanning simply goes on),
 * and -1 when the body never ends.
 */
function heredocEnd(command: string, at: number): number {
  const opener = readHeredocOpener(command, at);
  if (!opener) return at + 1;
  const lineEnd = command.indexOf('\n', opener.next);
  return lineEnd < 0 ? -1 : heredocBodyEnd(command, lineEnd + 1, opener);
}

/**
 * The last index of a span at `index` whose characters are not syntax inside
 * a substitution: an escape, a quoted string, or a heredoc's body. Null when
 * none starts at `index`; -1 when it never ends.
 */
function opaqueSpanEnd(
  command: string,
  index: number,
  arithmetic: boolean,
): number | null {
  const char = command[index];
  if (char === '\\') return index + 1;
  if (char === "'" || char === '"') return command.indexOf(char, index + 1);
  // In arithmetic, `<<` is a left shift, not a heredoc.
  const heredoc =
    !arithmetic &&
    command.startsWith('<<', index) &&
    command[index + 2] !== '<';
  return heredoc ? heredocEnd(command, index) : null;
}

/** A `<<` operator's delimiter at `at`, and the index past it. */
function readHeredocOpener(
  command: string,
  at: number,
): { delimiter: string; stripTabs: boolean; next: number } | null {
  let cursor = at + 2;
  const stripTabs = command[cursor] === '-';
  if (stripTabs) cursor++;
  // The tokenizer's own word reader, so both agree where the delimiter ends
  // (`<<\EOF`, `<<'E F'`).
  const word = readShellWord(command, cursor);
  if (!word || word.value === '') return null;
  if (expandingDelimiter(command.slice(cursor, word.next))) return null;
  return { delimiter: word.value, stripTabs, next: word.next };
}

/**
 * Read one word starting at `from`, for heredoc delimiters and redirection
 * targets. Returns its value with quotes and escapes removed, the index just
 * past it, and whether any of it was quoted or escaped; null for an
 * unterminated quote. A line break before the word gives an empty one.
 */
function readShellWord(
  command: string,
  from: number,
): { value: string; next: number; quoted: boolean } | null {
  let cursor = from;
  while (cursor < command.length && WHITESPACE.test(command[cursor])) {
    if (command[cursor] === '\n') {
      return { value: '', next: cursor, quoted: false };
    }
    cursor++;
  }
  let value = '';
  let quoted = false;
  while (cursor < command.length && !isWordEnd(command, cursor)) {
    const span = quotedSpan(command, cursor);
    if (span === null) return null;
    quoted ||= span.quoted;
    value += span.value;
    cursor = span.next;
  }
  return { value, next: cursor, quoted };
}

function isWordEnd(command: string, at: number): boolean {
  const char = command[at];
  return (
    WHITESPACE.test(char) ||
    char === '<' ||
    char === '>' ||
    isSeparatorStart(command, at)
  );
}

/**
 * True when a heredoc delimiter's text holds an expansion (`<<$'EOF'`,
 * `<<$(x)`). Bash reads those its own way, so the body's end is not known.
 */
function expandingDelimiter(text: string): boolean {
  return /[$`]/.test(text);
}

/**
 * The text at `at`: a backslash escape, a quoted string, or one plain
 * character. Null for an escape or a quote left open at the end.
 */
function quotedSpan(
  command: string,
  at: number,
): { value: string; next: number; quoted: boolean } | null {
  const char = command[at];
  if (char === '\\') {
    if (at + 1 >= command.length) return null;
    return { value: command[at + 1], next: at + 2, quoted: true };
  }
  if (char !== "'" && char !== '"') {
    return { value: char, next: at + 1, quoted: false };
  }
  const end = command.indexOf(char, at + 1);
  if (end < 0) return null;
  return { value: command.slice(at + 1, end), next: end + 1, quoted: true };
}

/** The last index of the delimiter line of a body starting at `from`; -1. */
function heredocBodyEnd(
  command: string,
  from: number,
  opener: { delimiter: string; stripTabs: boolean },
): number {
  let lineStart = from;
  for (;;) {
    const end = command.indexOf('\n', lineStart);
    const raw = command.slice(lineStart, end < 0 ? command.length : end);
    const line = opener.stripTabs ? raw.replace(/^\t+/, '') : raw;
    if (line === opener.delimiter) {
      return (end < 0 ? command.length : end) - 1;
    }
    if (end < 0) return -1;
    lineStart = end + 1;
  }
}

/** Add nested scripts to a segment that runs them. */
function attachNested(segment: ShellSegment, nested: ShellSegment[]): void {
  if (nested.length > 0)
    segment.nested = [...(segment.nested ?? []), ...nested];
}

/** A heredoc's body lines up to its delimiter, and the index past them. */
function readHeredocBody(
  command: string,
  doc: PendingHeredoc,
  from: number,
): { body: string; next: number; terminated: boolean } {
  const body: string[] = [];
  let cursor = from;
  for (;;) {
    const end = command.indexOf('\n', cursor);
    const raw = command.slice(cursor, end < 0 ? command.length : end);
    const line = doc.stripTabs ? raw.replace(/^\t+/, '') : raw;
    cursor = end < 0 ? command.length : end + 1;
    const terminated = line === doc.delimiter;
    if (!terminated) body.push(line);
    if (terminated || end < 0) {
      return { body: body.join('\n'), next: cursor, terminated };
    }
  }
}

/**
 * A command substitution starting at `index`: `$(…)`, a backtick pair,
 * `<(…)` or `>(…)`. `body` is the script it runs, or null for an arithmetic
 * `$((…))`, which runs none. Null when there is none at `index`.
 */
function scanSubstitution(
  command: string,
  index: number,
): { next: number; bodies: string[] } | 'unterminated' | null {
  const char = command[index];
  if (char === '`') {
    const end = command.indexOf('`', index + 1);
    if (end < 0) return 'unterminated';
    return { next: end + 1, bodies: [command.slice(index + 1, end)] };
  }
  const opensParen =
    (char === '$' || char === '<' || char === '>') &&
    command[index + 1] === '(';
  if (!opensParen) return null;
  const arithmetic = char === '$' && command[index + 2] === '(';
  const end = matchingParenthesis(command, index + 1, arithmetic);
  if (end < 0) return 'unterminated';
  const inner = command.slice(index + 2, end);
  if (char !== '$' || command[index + 2] !== '(') {
    return { next: end + 1, bodies: [inner] };
  }
  // An arithmetic `$((…))` runs no command itself, but the substitutions
  // inside it do.
  const bodies = substitutionBodies(inner);
  return bodies === null ? 'unterminated' : { next: end + 1, bodies };
}

/**
 * The scripts every command substitution in `text` runs, or null when one is
 * unterminated. For heredoc bodies, which hold no quotes the shell honours.
 */
function substitutionBodies(text: string): string[] | null {
  const bodies: string[] = [];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '\\') {
      index++;
      continue;
    }
    if (text[index] !== '`' && text[index] !== '$') continue;
    const substitution = scanSubstitution(text, index);
    if (substitution === 'unterminated') return null;
    if (!substitution) continue;
    bodies.push(...substitution.bodies);
    index = substitution.next - 1;
  }
  return bodies;
}

function scanDoubleQuoted(
  command: string,
  start: number,
): { value: string; next: number; substitutions: string[] } | null {
  let value = '';
  const substitutions: string[] = [];
  let index = start + 1;
  while (index < command.length) {
    if (command[index] === '"')
      return { value, next: index + 1, substitutions };
    const step = doubleQuotedStep(command, index);
    if (!step) return null;
    value += step.text;
    substitutions.push(...step.bodies);
    index = step.next;
  }
  return null;
}

/** One escape, substitution or character inside double quotes. */
function doubleQuotedStep(
  command: string,
  index: number,
): { text: string; next: number; bodies: string[] } | null {
  const char = command[index];
  if (char === '\\' && index + 1 < command.length) {
    return { text: command[index + 1], next: index + 2, bodies: [] };
  }
  if (char === '`' || (char === '$' && command[index + 1] === '(')) {
    const substitution = scanSubstitution(command, index);
    if (substitution === 'unterminated' || !substitution) return null;
    return {
      text: command.slice(index, substitution.next),
      next: substitution.next,
      bodies: substitution.bodies,
    };
  }
  return { text: char, next: index + 1, bodies: [] };
}

/** The single-character escapes `$'…'` decodes. */
const ANSI_C_ESCAPES: Readonly<Record<string, string>> = {
  a: '\x07',
  b: '\b',
  e: '\x1b',
  E: '\x1b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
};

/**
 * `$'…'`: backslash escapes are honoured, so `\'` does not end the quote, and
 * decoded as bash decodes them (`\x67`, `g`, `\147` are all `g`).
 */
function scanDollarQuoted(
  command: string,
  start: number,
): { value: string; next: number } | null {
  let value = '';
  let index = start + 1;
  while (index < command.length) {
    const char = command[index];
    if (char === "'") return { value, next: index + 1 };
    if (char !== '\\' || index + 1 >= command.length) {
      value += char;
      index++;
      continue;
    }
    const decoded = decodeAnsiCEscape(command, index + 1);
    value += decoded.value;
    index = decoded.next;
  }
  return null;
}

/** Decode the escape whose letter is at `at` (just past the backslash). */
function decodeAnsiCEscape(
  command: string,
  at: number,
): { value: string; next: number } {
  const letter = command[at];
  const numeric =
    /^x([0-9A-Fa-f]{1,2})/.exec(command.slice(at)) ??
    /^u([0-9A-Fa-f]{1,4})/.exec(command.slice(at)) ??
    /^U([0-9A-Fa-f]{1,8})/.exec(command.slice(at));
  if (numeric) {
    return {
      value: String.fromCodePoint(Number.parseInt(numeric[1], 16)),
      next: at + numeric[0].length,
    };
  }
  const octal = /^[0-7]{1,3}/.exec(command.slice(at));
  if (octal) {
    return {
      value: String.fromCharCode(Number.parseInt(octal[0], 8)),
      next: at + octal[0].length,
    };
  }
  return { value: ANSI_C_ESCAPES[letter] ?? letter, next: at + 1 };
}

function matchingParenthesis(
  command: string,
  open: number,
  arithmetic = false,
): number {
  let depth = 0;
  for (let index = open; index < command.length; index++) {
    const opaqueEnd = opaqueSpanEnd(command, index, arithmetic);
    if (opaqueEnd !== null) {
      if (opaqueEnd < 0) return -1;
      index = opaqueEnd;
      continue;
    }
    const char = command[index];
    if (char === '(') depth++;
    else if (char === ')') {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

const SEPARATORS = [
  '&&',
  '||',
  ';;&',
  ';;',
  ';&',
  ';',
  '|&',
  '|',
  '&',
  '(',
  ')',
];

/** Operators that end a `case` branch; a pattern follows each. */
export const CASE_BRANCH_ENDS: ReadonlySet<string> = new Set([
  ';;',
  ';&',
  ';;&',
]);

function separatorAt(command: string, index: number): string | null {
  // `&>` / `&>>` are redirections, handled before this is reached.
  for (const separator of SEPARATORS) {
    if (command.startsWith(separator, index)) return separator;
  }
  return null;
}

function isSeparatorStart(command: string, index: number): boolean {
  return separatorAt(command, index) !== null;
}

interface RedirectionScan {
  next: number;
  heredoc: boolean;
  /** `<<<`: the word that follows is fed to the command on stdin. */
  hereString?: boolean;
  stripTabs: boolean;
  consumedFdDigits: boolean;
  fdDigits: number;
}

/**
 * Recognize a redirection operator at `index`. Redirections and their targets
 * are dropped: `git push origin main 2>&1` must resolve `origin`, not `2>&1`,
 * and a heredoc body is data the shell never executes.
 */
function scanRedirection(
  command: string,
  index: number,
  current: string,
  started: boolean,
): RedirectionScan | null {
  const char = command[index];
  if (char === '&') {
    if (command[index + 1] !== '>') return null;
    return {
      next: index + (command.startsWith('&>>', index) ? 3 : 2),
      heredoc: false,
      stripTabs: false,
      consumedFdDigits: false,
      fdDigits: 0,
    };
  }
  if (char !== '<' && char !== '>') return null;
  // Tested only at a `<` or `>`. The tokenizer calls this for every character,
  // and a regex over the word being built re-flattens it each time, which is
  // quadratic in a long word (#2180).
  const isFdPrefixed = started && /^\d+$/.test(current);
  const fdDigits = isFdPrefixed ? current.length : 0;
  if (command.startsWith('<<<', index)) {
    return {
      next: index + 3,
      heredoc: false,
      hereString: true,
      stripTabs: false,
      consumedFdDigits: isFdPrefixed,
      fdDigits,
    };
  }
  if (command.startsWith('<<', index)) {
    const stripTabs = command[index + 2] === '-';
    return {
      next: index + (stripTabs ? 3 : 2),
      heredoc: true,
      stripTabs,
      consumedFdDigits: isFdPrefixed,
      fdDigits,
    };
  }
  let length = 1;
  const next = command[index + 1];
  if (next === '>' || next === '&' || next === '|') length = 2;
  return {
    next: index + length,
    heredoc: false,
    stripTabs: false,
    consumedFdDigits: isFdPrefixed,
    fdDigits,
  };
}

const ENV_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * Reserved words that open a command within the same segment (#821): a brace
 * group `{ git push; }`, a negation `! git push`, and the bodies and
 * conditions of `if` / `while` / `until` / `for`: `if git push; then …`,
 * `do git push; done`, `else git push`. The command after them runs.
 */
/** Words besides the opening reserved words that `((` may follow. */
const ARITHMETIC_LEADERS: ReadonlySet<string> = new Set([
  'for',
  'time',
  '-p',
  'coproc',
]);

const OPENING_RESERVED_WORDS = new Set([
  '{',
  '!',
  'if',
  'then',
  'else',
  'elif',
  'do',
  'while',
  'until',
]);

/**
 * Prefix commands that run the rest of the segment as a command (#821, #2081),
 * each with the options it takes a separate value for. Those in
 * `PREFIX_POSITIONALS` also take positional words before the command.
 */
const PREFIX_VALUE_OPTIONS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    'sudo',
    new Set(['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '-T']),
  ],
  ['env', new Set(['-u', '-C', '-S', '--unset', '--chdir'])],
  ['command', new Set<string>()],
  ['exec', new Set(['-a'])],
  ['time', new Set(['-f', '-o'])],
  ['nohup', new Set<string>()],
  ['timeout', new Set(['-s', '-k', '--signal', '--kill-after'])],
  ['builtin', new Set<string>()],
  ['doas', new Set(['-u', '-C'])],
  ['nice', new Set(['-n', '--adjustment'])],
  ['setsid', new Set<string>()],
  ['stdbuf', new Set(['-i', '-o', '-e', '--input', '--output', '--error'])],
  ['ionice', new Set(['-c', '-n', '-p', '--class', '--classdata', '--pid'])],
  ['flock', new Set(['-w', '-E', '--timeout', '--conflict-exit-code'])],
  ['taskset', new Set<string>()],
  ['chrt', new Set<string>()],
  [
    'xargs',
    new Set([
      '-n',
      '-L',
      '-I',
      '-P',
      '-s',
      '-d',
      '-E',
      '-a',
      '--max-args',
      '--max-lines',
      '--replace',
      '--max-procs',
      '--max-chars',
      '--delimiter',
      '--eof',
      '--arg-file',
    ]),
  ],
]);

/**
 * Positional words a prefix takes before the command: `timeout` its
 * duration, `flock` its lock file, `taskset` its CPU mask, `chrt` its
 * priority.
 */
const PREFIX_POSITIONALS: ReadonlyMap<string, number> = new Map([
  ['timeout', 1],
  ['flock', 1],
  ['taskset', 1],
  ['chrt', 1],
]);

/** Index past a prefix command's options (and `--`), from `index`. */
function skipPrefixOptions(
  words: string[],
  index: number,
  valueOptions: ReadonlySet<string>,
): number {
  let at = index;
  while (at < words.length && words[at].startsWith('-') && words[at] !== '-') {
    if (words[at] === '--') return at + 1;
    at += takesValue(words[at], valueOptions) ? 2 : 1;
  }
  return at;
}

/** An option that takes the next word, alone or last in a short cluster. */
function takesValue(word: string, valueOptions: ReadonlySet<string>): boolean {
  if (valueOptions.has(word)) return true;
  if (!/^-[A-Za-z0-9]{2,}$/.test(word)) return false;
  // As getopt reads a cluster: the first letter that takes a value takes the
  // rest of the cluster (`-uroot` is `-u root`), and the next word only when
  // nothing follows it (`-iu root`).
  for (let at = 1; at < word.length; at++) {
    if (valueOptions.has(`-${word[at]}`)) return at === word.length - 1;
  }
  return false;
}

/**
 * Index of `name` in command position. Returns -1 when the segment runs
 * something else.
 *
 * Skipped before the command word, in any order and repeated: leading
 * `VAR=value` assignments, the opening reserved words above, and the prefix
 * commands `sudo`, `env`, `command`, `exec`, `time`, `nohup`, `timeout <n>`
 * and `xargs`, with their options (#821). `xargs <cmd>` runs `<cmd>` with
 * arguments read from stdin that this parser can't see, so only the visible
 * ones inform attribution. `command -v` / `-V` only looks a command up
 * without running it, so it answers -1.
 */
export function commandWordIndex(words: string[], name: string): number {
  const index = commandPosition(words);
  return index >= 0 && commandName(words[index]) === name ? index : -1;
}

/**
 * Index of the word in command position, past assignments, opening reserved
 * words and prefix commands; -1 when the segment runs nothing or its prefix
 * does not run the rest (`command -v`).
 */
function commandPosition(words: string[]): number {
  let index = skipOpeners(words, 0);
  let next = skipCommandPrefix(words, index);
  while (next !== index) {
    if (next < 0) return -1;
    index = skipOpeners(words, next);
    next = skipCommandPrefix(words, index);
  }
  return index < words.length ? index : -1;
}

/**
 * How `xargs` feeds the command, when it is a prefix: `append` adds words read
 * from stdin after the visible ones; `replace` (`-I`, `-i`, `--replace`)
 * substitutes them for a placeholder anywhere in the command.
 */
export type XargsMode = 'none' | 'append' | 'replace';

function xargsModeAt(words: string[], position: number): XargsMode {
  const at = words
    .slice(0, position)
    .findIndex((word) => commandName(word) === 'xargs');
  if (at < 0) return 'none';
  return xargsReplaceString(words, position) === null ? 'append' : 'replace';
}

/** How `xargs` feeds the segment's command; `none` when it doesn't. */
export function segmentXargsMode(words: string[]): XargsMode {
  const position = commandPosition(words);
  return position < 0 ? 'none' : xargsModeAt(words, position);
}

/**
 * The `NAME=value` assignments a segment makes for its command, through
 * leading assignments or an `env` prefix: `GH_REPO=x gh …`,
 * `env GIT_DIR=/y git …`.
 */
export function segmentAssignments(words: string[]): Map<string, string> {
  const position = commandPosition(words);
  const assignments = new Map<string, string>();
  const end = position < 0 ? words.length : position;
  for (const word of words.slice(0, end)) {
    const match = ASSIGNMENT_RE.exec(word);
    if (match) assignments.set(match[1], match[2]);
  }
  return assignments;
}

/**
 * The program a command word runs, by basename: `/usr/bin/git` is `git` and
 * `/bin/sh` is `sh`. A host that spawns a program by its full path, as
 * spawn-style `{command, args}` payloads do, otherwise slipped past the
 * classifier (#2073, #2081).
 */
function commandName(word: string | undefined): string | undefined {
  if (word === undefined) return undefined;
  const separator = Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\'));
  // `git.exe` is `git` too.
  return word.slice(separator + 1).replace(/\.exe$/i, '');
}

/**
 * Index past leading assignments and opening reserved words. A PowerShell
 * assignment (`$out = git …`) is NOT skipped: read as a shell command, `$out`
 * is the program, and that reading fails closed (#2081).
 */
function skipOpeners(words: string[], index: number): number {
  let at = index;
  for (;;) {
    const word = words[at];
    if (word === undefined) return at;
    if (OPENING_RESERVED_WORDS.has(word) || ENV_ASSIGNMENT_RE.test(word)) {
      at++;
    } else {
      const named = namedOpenerWidth(words, at);
      if (named === 0) return at;
      at += named;
    }
  }
}

/**
 * Words opening a named body whose command follows (#2081): `function NAME`
 * (the body runs when NAME is called; reading it here errs toward blocking)
 * and `coproc [NAME]`, which runs its command in the background. 0 when
 * neither starts at `at`.
 */
function namedOpenerWidth(words: string[], at: number): number {
  if (words[at] === 'function') return words[at + 1] === undefined ? 1 : 2;
  if (words[at] !== 'coproc') return 0;
  // `coproc NAME { …; }` names it; `coproc cmd …` does not.
  return words[at + 2] === '{' ? 2 : 1;
}

/**
 * Index past the prefix command at `index` and its options; `index` itself
 * when the word there is no prefix; -1 when the prefix doesn't run the rest.
 */
function skipCommandPrefix(words: string[], index: number): number {
  const prefix = commandName(words[index]) ?? '';
  const valueOptions = PREFIX_VALUE_OPTIONS.get(prefix);
  if (!valueOptions) return index;
  if (prefix === 'command' && isLookupOnly(words, index + 1)) return -1;
  const end = skipPrefixOptions(words, index + 1, valueOptions);
  return end + (PREFIX_POSITIONALS.get(prefix) ?? 0);
}

/** `command -v` / `-V` (alone or bundled) only prints what would run. */
function isLookupOnly(words: string[], index: number): boolean {
  for (let at = index; words[at]?.startsWith('-'); at++) {
    if (/^-[A-Za-z]*[vV]/.test(words[at])) return true;
  }
  return false;
}

/** Git global options that take a separate value word. */
const GIT_GLOBAL_VALUE_OPTIONS = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--exec-path',
  '--config-env',
]);
/** Git global options that take no value. */
const GIT_GLOBAL_FLAGS = new Set([
  '--no-pager',
  '--paginate',
  '-p',
  '--bare',
  '--no-replace-objects',
  '--literal-pathspecs',
  '--glob-pathspecs',
  '--noglob-pathspecs',
  '--icase-pathspecs',
  '--no-optional-locks',
]);
/** Global options that only change WHERE git runs, not which remote it picks. */
const GIT_DIRECTORY_OPTIONS = new Set(['-C']);
/** Global options that set a config value inline. */
const GIT_CONFIG_OPTIONS = new Set(['-c', '--config-env']);

export interface GitCommandHead {
  /** Directories named by `-C`, in order, each relative to the previous. */
  chdirs: string[];
  /**
   * True when a global option other than `-C` and the paging flags was
   * present. Those can rewrite `remote.<name>.url`, relocate the git dir, or
   * install a different credential helper, so a mutation carrying one cannot
   * be attributed to a remote read from the working directory.
   */
  redirected: boolean;
  /** Values set inline with `-c` / `--config-env` (`alias.x=push`, …). */
  configs: string[];
  /** The git subcommand, or undefined when the segment is only options. */
  subcommand?: string;
  /** Words after the subcommand. */
  args: string[];
}

/** Parse a tokenized segment as a `git` invocation, or return null. */
export function parseGitCommand(words: string[]): GitCommandHead | null {
  const gitIndex = commandWordIndex(words, 'git');
  if (gitIndex < 0) return null;
  const globals: GitGlobals = { chdirs: [], configs: [], redirected: false };
  let index = gitIndex + 1;
  while (index < words.length && words[index].startsWith('-')) {
    index = applyGitGlobalOption(words, index, globals);
    if (index < 0) return { ...globals, args: [] };
  }
  const subcommand = words[index];
  return {
    ...globals,
    subcommand,
    args: subcommand === undefined ? [] : words.slice(index + 1),
  };
}

/** What git's global options before the subcommand set. */
type GitGlobals = Pick<GitCommandHead, 'chdirs' | 'configs' | 'redirected'>;

/**
 * Apply the global option at `index` to `globals`. Returns the index past
 * it, or -1 when it needs a value and none follows (redirected, with no
 * subcommand).
 */
function applyGitGlobalOption(
  words: string[],
  index: number,
  globals: GitGlobals,
): number {
  const word = words[index];
  const [name] = word.split('=', 1);
  if (GIT_GLOBAL_FLAGS.has(word)) return index + 1;
  if (word.includes('=') && GIT_GLOBAL_VALUE_OPTIONS.has(name)) {
    recordGitGlobalValue(name, word.slice(name.length + 1), globals);
    return index + 1;
  }
  if (word.startsWith('-C') && word.length > 2) {
    globals.chdirs.push(word.slice(2));
    return index + 1;
  }
  if (GIT_GLOBAL_VALUE_OPTIONS.has(word)) {
    const value = words[index + 1];
    if (value === undefined) {
      globals.redirected = true;
      return -1;
    }
    recordGitGlobalValue(word, value, globals);
    return index + 2;
  }
  // An unknown global option may do anything; treat it as redirecting.
  globals.redirected = true;
  return index + 1;
}

function recordGitGlobalValue(
  name: string,
  value: string,
  globals: GitGlobals,
): void {
  if (GIT_DIRECTORY_OPTIONS.has(name)) globals.chdirs.push(value);
  else globals.redirected = true;
  if (GIT_CONFIG_OPTIONS.has(name)) globals.configs.push(value);
}

function hasNewBranchFlag(args: string[], flags: string[]): boolean {
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--') return false;
    if (flags.includes(args[index])) {
      const name = args[index + 1];
      return name !== undefined && name.length > 0 && !name.startsWith('-');
    }
  }
  return false;
}

/** Every segment, including those inside unwrapped `-c` payloads, however deep. */
export function flattenShellSegments(segments: ShellSegment[]): ShellSegment[] {
  return segments.flatMap((segment) =>
    segment.nested
      ? [segment, ...flattenShellSegments(segment.nested)]
      : [segment],
  );
}

/**
 * A word whose value is only known when the shell runs it: a parameter
 * expansion, a command substitution, or a brace expansion or glob. Quotes are
 * gone by now, so a quoted `*` reads the same, which errs toward not knowing.
 */
function isRuntimeWord(word: string | undefined): boolean {
  if (word === undefined) return false;
  return (
    /[$`*?]/.test(word) ||
    /\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(word) ||
    /\[[^\]]+\]/.test(word)
  );
}

/** A program name the parser can take at its word: `git`, `gh`, `python3`. */
const PLAIN_PROGRAM_RE = /^[A-Za-z0-9._+-]+$/;

/**
 * True when the program a command word runs is only known at run time. The
 * WHOLE word is read, not just its basename: `${GIT:-/usr/bin/git}` and
 * `$(command -v git)` end in a plain-looking name without being one (#2081).
 * A runtime directory before a plain name (`$HOME/bin/git`) still runs that
 * program.
 */
function isRuntimeProgram(word: string | undefined): boolean {
  return isRuntimeWord(word) && !PLAIN_PROGRAM_RE.test(commandName(word) ?? '');
}

const ASSIGNMENT_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;

/** What the command says about the names the parser cannot resolve alone. */
interface UnresolvedContext {
  /** Every value each name is given anywhere in the command. */
  values: Map<string, string[]>;
  /** The shell functions the command defines. */
  functions: Set<string>;
  /** The command's raw text. */
  command: string;
}

/**
 * Every value each name is given anywhere in the command: `x=…` words in any
 * position, and `for x in …` lists. Order and scope are ignored on purpose:
 * these values only ever ADD suspicion (a value naming a push makes `$x`
 * suspect) and never clear it, so reading one that is not in effect can block
 * a command but cannot let a push through (#2081).
 */
function assignedValues(segments: ShellSegment[]): Map<string, string[]> {
  const values = new Map<string, string[]>();
  const add = (name: string, value: string): void => {
    const list = values.get(name);
    if (list) list.push(value);
    else values.set(name, [value]);
  };
  for (const { words } of segments) {
    for (const word of words) {
      const match = ASSIGNMENT_RE.exec(word);
      if (match) add(match[1], match[2]);
    }
    const forIndex = words.indexOf('for');
    if (forIndex >= 0 && words[forIndex + 2] === 'in') {
      for (const value of words.slice(forIndex + 3)) {
        add(words[forIndex + 1], value);
      }
    }
  }
  return values;
}

/**
 * Every name the command assigns anywhere, by `x=…` in any position (an
 * `export x=…` included). A push or `gh` call can be redirected by one set
 * earlier in the command, not only by its own prefix.
 */
export function assignedNames(segments: ShellSegment[]): Set<string> {
  return new Set(assignedValues(flattenShellSegments(segments)).keys());
}

/** The shell functions the command defines: `f() { …; }`, `function f`. */
/** Prefixes that run a builtin in this shell, so its effect on the shell holds. */
const IN_SHELL_PREFIXES: ReadonlySet<string> = new Set([
  'command',
  'builtin',
  'time',
]);

/**
 * The index of the first of `names` in command position when this shell runs
 * it, past assignments, opening reserved words and the in-shell prefixes
 * `command`, `builtin` and `time`; -1 otherwise, and `UNKNOWN_IN_SHELL`
 * when such a prefix carries an option it may not take. Behind any other
 * prefix (`env`, `sudo`, `timeout`) the name runs as a program in a child
 * process.
 */
export function inShellCommandIndex(
  words: string[],
  names: ReadonlySet<string>,
): number {
  let index = skipOpeners(words, 0);
  while (IN_SHELL_PREFIXES.has(words[index] ?? '')) {
    const prefix = words[index];
    index = skipInShellOptions(words, skipOpeners(words, index + 1), prefix);
    if (index < 0) return index;
  }
  return names.has(words[index] ?? '') ? index : -1;
}

/**
 * Past the options of `command`, `builtin` or `time`: `--`, and `-p` for
 * `command` and `time` (`builtin` takes none). -1 for `command -v` / `-V`,
 * which only looks the name up; `UNKNOWN_IN_SHELL` for any other option,
 * which bash rejects without running anything, but another shell may read.
 */
function skipInShellOptions(
  words: string[],
  from: number,
  prefix: string | undefined,
): number {
  let index = from;
  while (words[index]?.startsWith('-')) {
    const word = words[index];
    if (/^-[A-Za-z]*[vV]/.test(word)) return -1;
    const takesP = prefix !== 'builtin' && word === '-p';
    if (word !== '--' && !takesP) return UNKNOWN_IN_SHELL;
    index++;
  }
  return index;
}

/** `inShellCommandIndex` cannot tell whether the name runs. */
export const UNKNOWN_IN_SHELL = -2;

/** True when the command defines a shell function. */
export function definesFunction(segments: ShellSegment[]): boolean {
  return definedFunctions(flattenShellSegments(segments)).size > 0;
}

function definedFunctions(segments: ShellSegment[]): Set<string> {
  const names = new Set<string>();
  const meaningful = segments.filter(
    (segment) => segment.subshell || segment.words.length > 0,
  );
  meaningful.forEach((segment, index) => {
    const { words } = segment;
    if (words[0] === 'function' && words[1]) names.add(words[1]);
    const opens = meaningful[index + 1]?.subshell === 'open';
    const closes = meaningful[index + 2]?.subshell === 'close';
    if (words.length === 1 && opens && closes) names.add(words[0]);
  });
  return names;
}

/**
 * The plain words a word may stand for: its own text, plus every value given
 * to a name it references, split into words.
 */
function candidateTokens(
  word: string,
  values: Map<string, string[]>,
): string[] {
  const texts = [word];
  for (const match of word.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) {
    texts.push(...(values.get(match[1]) ?? []));
  }
  return texts.flatMap((text) =>
    text.split(/[^A-Za-z0-9_./=-]+/).filter(Boolean),
  );
}

/**
 * True when the tokens name a mutation the push gate checks: `push`, a new
 * branch (`checkout` / `switch` with `-b`, `-B`, `-c` or `-C`), or
 * `pr create` / `pr new`.
 */
function namesGatedMutation(tokens: string[]): boolean {
  return tokens.some(
    (token, index) =>
      token === 'push' ||
      (token === 'pr' && GH_PR_CREATE.has(tokens[index + 1] ?? '')) ||
      ((token === 'checkout' || token === 'switch') &&
        tokens.slice(index + 1).some((arg) => NEW_BRANCH_FLAGS.includes(arg))),
  );
}

/** `gh pr` commands that open a pull request: `create` and its alias `new`. */
const GH_PR_CREATE: ReadonlySet<string> = new Set(['create', 'new']);

/** Programs whose subcommand decides whether the push gate applies. */
const GATED_PROGRAMS: ReadonlySet<string> = new Set(['git', 'gh']);

/** The `gh` command group and command words, past `-R` / `--repo` options. */
function ghCommandWords(words: string[], ghIndex: number): string[] {
  const found: string[] = [];
  for (let index = ghIndex + 1; index < words.length && found.length < 2; ) {
    const word = words[index];
    if (word === '-R' || word === '--repo') index += 2;
    else if (word.startsWith('-')) index++;
    else {
      found.push(word);
      index++;
    }
  }
  return found;
}

/**
 * The placeholder `xargs -I` / `-i` / `--replace` substitutes its input for,
 * or null when xargs (if it is a prefix at all) appends its input instead.
 */
function xargsReplaceString(words: string[], position: number): string | null {
  const at = words
    .slice(0, position)
    .findIndex((word) => commandName(word) === 'xargs');
  if (at < 0) return null;
  for (let index = at + 1; index < position; index++) {
    const word = words[index];
    if (word === '--replace') return '{}';
    if (word.startsWith('--replace=')) return word.slice('--replace='.length);
    // `-I`, `-i`, alone or in a cluster (`-0I{}`, `-0I {}`, `-0i`).
    const short = /^-[0-9A-Za-z]*?([Ii])(.*)$/.exec(word);
    if (!short) continue;
    if (short[2] !== '') return short[2];
    return short[1] === 'I' ? (words[index + 1] ?? null) : '{}';
  }
  return null;
}

/** The `xargs -I` placeholder of the segment's command, if any. */
export function segmentXargsReplaceString(words: string[]): string | null {
  const position = commandPosition(words);
  return position < 0 ? null : xargsReplaceString(words, position);
}

/**
 * Why one segment's program, or its git or gh subcommand, cannot be resolved
 * from the command text while it may be a gated mutation; null when it can
 * be, or cannot be a gated mutation (#2081).
 */
function unresolvedSegmentReason(
  words: string[],
  context: UnresolvedContext,
): string | null {
  const position = commandPosition(words);
  if (position < 0) return null;
  const word = words[position];
  if (isRuntimeProgram(word) || context.functions.has(word)) {
    return runtimeProgramReason(words, position, context);
  }
  const program = commandName(word) ?? '';
  if (program === 'git') return gitSubcommandReason(words, position);
  if (program === 'gh') return ghCommandReason(words, position);
  if (
    SHELL_WRAPPERS.includes(program) ||
    program === 'source' ||
    program === '.'
  ) {
    return stdinScriptReason(words, position, context);
  }
  return null;
}

/**
 * A program named by a variable, a substitution or a function the command
 * defines. It may be a gated mutation when its words, with every value the
 * command gives the names in them, name one; or when it may be git or gh and
 * an argument is itself only known at run time
 * (`g=git; $g $(printf pu%s sh) …`).
 */
function runtimeProgramReason(
  words: string[],
  position: number,
  context: UnresolvedContext,
): string | null {
  const programTokens = candidateTokens(words[position], context.values);
  const args = words.slice(position + 1);
  const argTokens = args.flatMap((arg) => candidateTokens(arg, context.values));
  const mayBeGitOrGh = programTokens.some((token) =>
    GATED_PROGRAMS.has(commandName(token) ?? ''),
  );
  const suspect =
    namesGatedMutation([...programTokens, ...argTokens]) ||
    (mayBeGitOrGh && args.some((arg) => isRuntimeWord(arg)));
  return suspect
    ? `it runs a program named by a variable, substitution or function (${words[position]}), so Spellguard cannot tell whether it is a git or gh mutation`
    : null;
}

/**
 * A git subcommand known only at run time (`git $op`), one `xargs` supplies
 * or substitutes, or one an inline alias redefines (`git -c alias.x=push x`).
 * Any of these may be a push, so it is never taken as harmless.
 */
function gitSubcommandReason(words: string[], position: number): string | null {
  const git = parseGitCommand(words);
  if (!git) return null;
  const placeholder = xargsReplaceString(words, position);
  const fromInput = (word: string | undefined): boolean =>
    placeholder !== null && word !== undefined && word.includes(placeholder);
  if (git.subcommand === undefined) {
    return xargsModeAt(words, position) === 'none'
      ? null
      : 'xargs supplies the git subcommand from its input';
  }
  if (isRuntimeWord(git.subcommand) || fromInput(git.subcommand)) {
    return `the git subcommand is only known when the command runs (${git.subcommand})`;
  }
  if (
    git.configs.some((config) => /^alias\./i.test(config) || fromInput(config))
  ) {
    return 'the command sets git configuration inline that can redefine its subcommand (-c alias.…)';
  }
  return null;
}

/** `git remote` actions that change which URL a remote pushes to. */
const REMOTE_WRITES: ReadonlySet<string> = new Set([
  'add',
  'set-url',
  'rename',
  'remove',
  'rm',
]);
/** `git config` options that write. */
const CONFIG_WRITE_OPTIONS: ReadonlySet<string> = new Set([
  '--add',
  '--unset',
  '--unset-all',
  '--replace-all',
  '--rename-section',
  '--remove-section',
  '--edit',
  '-e',
]);

/**
 * Why the segment changes git configuration or a remote, or null: a later
 * push in the same command may write somewhere the configuration read before
 * the command ran does not say (#2081).
 */
export function gitConfigWriteReason(words: string[]): string | null {
  const git = parseGitCommand(words);
  if (git?.subcommand === 'remote') {
    const action = git.args.find((arg) => !arg.startsWith('-')) ?? '';
    return REMOTE_WRITES.has(action)
      ? `an earlier step changes a git remote (git remote ${action})`
      : null;
  }
  if (git?.subcommand !== 'config') return null;
  return configArgsWrite(git.args)
    ? 'an earlier step changes git configuration (git config)'
    : null;
}

function configArgsWrite(args: string[]): boolean {
  const [first] = args;
  if (first === 'set' || first === 'unset') return true;
  if (first === 'get' || first === 'list') return false;
  if (args.some((arg) => CONFIG_WRITE_OPTIONS.has(arg))) return true;
  if (
    args.some(
      (arg) => arg.startsWith('--get') || arg === '--list' || arg === '-l',
    )
  ) {
    return false;
  }
  // `git config <key> <value>` writes; `git config <key>` reads.
  return args.filter((arg) => !arg.startsWith('-')).length >= 2;
}

/** A `gh` command group, or `gh pr` command, only known at run time. */
function ghCommandReason(words: string[], position: number): string | null {
  const [group, command] = ghCommandWords(words, position);
  if (group === undefined) {
    return xargsModeAt(words, position) === 'none'
      ? null
      : 'xargs supplies the gh command from its input';
  }
  const placeholder = xargsReplaceString(words, position);
  const unknown = (word: string | undefined): boolean =>
    isRuntimeWord(word) ||
    (placeholder !== null && word !== undefined && word.includes(placeholder));
  if (unknown(group)) {
    return `the gh command is only known when the command runs (${group})`;
  }
  return group === 'pr' && unknown(command)
    ? `the gh command is only known when the command runs (pr ${command})`
    : null;
}

/**
 * A git or gh mutation anywhere in the text, read loosely: across separators
 * and quotes. Used only where the parser cannot see the script at all.
 */
const LOOSE_MUTATION_SCAN =
  /\bgit\b[\s\S]*\bpush\b|\bgh\b[\s\S]*\bpr\b[\s\S]*\b(?:create|new)\b/;

/**
 * A shell that reads its script from stdin (`echo '…' | sh`, `sh <<< '…'`,
 * `sh <<EOF`, `source <(…)`, `. /dev/stdin`) runs text the parser never sees
 * as a command. When the command's text mentions a git or gh mutation, that
 * text may be the script.
 */
function stdinScriptReason(
  words: string[],
  position: number,
  context: UnresolvedContext,
): string | null {
  return segmentShellReadsStdin(words) &&
    LOOSE_MUTATION_SCAN.test(context.command)
    ? 'it feeds a script to a shell on stdin, which Spellguard does not read'
    : null;
}

/** True when a shell given no `-c` reads its script from stdin. */
function shellReadsStdin(words: string[], shellIndex: number): boolean {
  if (shellScriptPayload(words, shellIndex) !== null) return false;
  let index = shellIndex + 1;
  while (index < words.length) {
    const word = words[index];
    if (word === '--' || word === '-') {
      index++;
      break;
    }
    const width = shellOptionWidth(word);
    if (width === 0) break;
    if (clusterHasFlag(word, 's')) return true;
    index += width;
  }
  // Past the options, an operand is a script file; with none, it is stdin.
  return index >= words.length || isStdinOperand(words[index]);
}

/** An operand that reads stdin, or a process substitution's output. */
function isStdinOperand(word: string): boolean {
  return (
    word === '-' ||
    word === '/dev/stdin' ||
    word === '/dev/fd/0' ||
    word === '/proc/self/fd/0' ||
    word.startsWith('<(')
  );
}

/**
 * True when the segment runs a shell that reads its script from stdin, or
 * sources one from stdin or a process substitution (`source <(…)`).
 */
function segmentShellReadsStdin(words: string[]): boolean {
  const position = commandPosition(words);
  if (position < 0) return false;
  const program = commandName(words[position]) ?? '';
  if (SHELL_WRAPPERS.includes(program)) return shellReadsStdin(words, position);
  if (program !== 'source' && program !== '.') return false;
  return words.slice(position + 1).some(isStdinOperand);
}

/**
 * Why the command may run a gated git or gh mutation that the parser cannot
 * resolve, or null (#2081). The push gate fails closed on it: `detectGitOp`
 * answers `'unparseable'` and the target resolver answers `unattributed`.
 *
 * - A program named by a variable, a substitution or a function the command
 *   defines (`g=git; $g push`, `$(command -v git) push`,
 *   `f(){ "$@"; }; f git push`) whose words, or the values the command gives
 *   the names in them, name a gated mutation. `"$PYTHON" -m pytest` does not.
 * - `git` with a subcommand known only at run time (`git $op`), set by
 *   `xargs`, or redefined by an inline alias.
 * - `gh` with a command group, or `gh pr` with a command, known only at run
 *   time.
 * - A shell reading its script from stdin, when the text mentions a mutation.
 *
 * A name set outside this command reads as unknown: `$g push` is caught by
 * its `push`, but a bare `$cmd` holding a whole push from an earlier tool
 * call is not. The git credential helper, which git itself invokes, remains
 * the authoritative gate where it is installed.
 */
export function unresolvedMutationReason(
  segments: ShellSegment[],
  command = '',
): string | null {
  const flat = flattenShellSegments(segments);
  const context: UnresolvedContext = {
    values: assignedValues(flat),
    functions: definedFunctions(flat),
    command,
  };
  for (const { words } of flat) {
    const reason = unresolvedSegmentReason(words, context);
    if (reason) return reason;
  }
  return gitAliasWriteReason(flat);
}

/**
 * A git alias the command defines (`git config alias.p push`, or through
 * `GIT_CONFIG_KEY_<n>` / `GIT_CONFIG_PARAMETERS`) while it also runs git
 * again: that later call may run any subcommand under the alias's name.
 */
function gitAliasWriteReason(flat: ShellSegment[]): string | null {
  const count = (test: (words: string[]) => boolean): number =>
    flat.filter(({ words }) => test(words)).length;
  const configWrites = count(gitConfigAliasWrite);
  const environment = count((words) =>
    words.some((word) => GIT_ALIAS_ENVIRONMENT.test(word)),
  );
  const gitCalls = count((words) => parseGitCommand(words) !== null);
  const defines = configWrites + environment > 0;
  return defines && gitCalls > configWrites
    ? 'the command defines a git alias, so a git command in it may run any subcommand'
    : null;
}

const GIT_ALIAS_ENVIRONMENT =
  /^GIT_CONFIG_(?:KEY_\d+|PARAMETERS)=[\s\S]*\balias\./i;

function gitConfigAliasWrite(words: string[]): boolean {
  const git = parseGitCommand(words);
  return (
    git?.subcommand === 'config' &&
    configArgsWrite(git.args) &&
    git.args.some((arg) => /^alias\./i.test(arg))
  );
}

function segmentGitOp(words: string[]): GitOp {
  const git = parseGitCommand(words);
  if (!git?.subcommand) return null;
  if (git.subcommand === 'push') return 'push';
  if (git.subcommand === 'checkout' && hasNewBranchFlag(git.args, ['-b', '-B']))
    return 'checkout_new_branch';
  if (
    git.subcommand === 'switch' &&
    hasNewBranchFlag(git.args, ['-b', '-B', '-c'])
  )
    return 'switch_new_branch';
  if (
    git.subcommand === 'commit' &&
    !git.args.includes('--help') &&
    !git.args.includes('-h')
  )
    return 'commit';
  return null;
}

// Raw-text scans, used ONLY when the tokenizer could not read the command.
// They are deliberately loose: the question they answer is "might this command
// touch GitHub?", and on an unreadable command the honest answer must err
// towards yes.
//
// `[^\n;&|]*` between the program and its subcommand, rather than `\s+`, is
// load-bearing: global options sit there. `git -C /x push`, `git --no-pager push`
// and `gh -R owner/repo pr create` all carry one, and requiring the subcommand
// to be the very next token made the fallback miss them and hand the hook a
// null op again — the exact fail-open this fallback exists to close. The
// character class stops the match at a command separator so the scan cannot
// pair a `git` in one command with a subcommand word in the next.
const UNPARSEABLE_GIT_SCAN =
  /\bgit\b[^\n;&|]*\b(?:push|commit|checkout|switch)\b/;
const UNPARSEABLE_GH_SCAN = /\bgh\b[^\n;&|]*\bpr\s+(?:create|new)\b/;
const UNPARSEABLE_MATERIALIZE_SCAN =
  /\bgit\b[^\n;&|]*\b(?:merge|rebase|cherry-pick|revert|pull|reset|restore|stash|checkout|switch)\b/;
const UNPARSEABLE_AMEND_SCAN = /--amend\b/;
/**
 * A push or a pull request anywhere in a command the parser cannot read.
 * Lines before a syntax error still run, and `g=git; $g push …` names no
 * `git` beside its `push`, so the scan matches the operation's word alone.
 */
const SYNTAX_FAILURE_MUTATION_SCAN = /\bpush\b|\bpr\b[\s\S]*\b(?:create|new)\b/;

/** A git operation `detectGitOps` can report. */
export type DetectedGitOp = Exclude<GitOp, null>;

/**
 * What a command the parser cannot read may run. Nested past what the parser
 * follows: valid, and it may run anything, so no text scan can clear it. A
 * syntax error: bash still runs the complete lines before it, and the parser
 * may fail where bash does not, so every line that parses on its own is
 * classified as usual; the command is also unparseable when its text
 * mentions a mutation anywhere.
 */
function failedCommandOps(
  cmd: string,
  failure: TokenizeFailure,
  parsedUpTo = 0,
): ReadonlySet<DetectedGitOp> {
  const ops = new Set<DetectedGitOp>();
  for (const fragment of failureFragments(cmd, parsedUpTo)) {
    for (const op of detectGitOps(fragment)) ops.add(op);
  }
  const mentions =
    UNPARSEABLE_GIT_SCAN.test(cmd) || SYNTAX_FAILURE_MUTATION_SCAN.test(cmd);
  if (failure === 'too-deep' || mentions) ops.add('unparseable');
  return ops;
}

/**
 * The parts of an unreadable multi-line command to classify: the longest
 * prefix of whole lines that parses, and each line on its own. None for a
 * single line.
 */
function failureFragments(cmd: string, parsedUpTo: number): string[] {
  const lines = cmd.split('\n');
  if (lines.length < 2) return [];
  // The lines the tokenizer read cleanly before failing: what bash runs
  // before a syntax error, multi-line constructs included.
  return parsedUpTo > 0 ? [cmd.slice(0, parsedUpTo), ...lines] : lines;
}

/**
 * Every git operation the command runs in COMMAND position, in no particular
 * order. A command whose text merely mentions a mutation (inside a quoted
 * argument, a heredoc body, a `#` comment, or a command substitution) runs
 * none.
 *
 * Holds `'unparseable'` when the parser cannot tell what the command runs and
 * it may run a git mutation: the command could not be tokenized and its raw
 * text mentions one, or `unresolvedMutationReason` names a segment it cannot
 * resolve. That is not "no git op": the push gate blocks on it.
 */
export function detectGitOps(cmd: string): ReadonlySet<DetectedGitOp> {
  const ops = new Set<DetectedGitOp>();
  if (typeof cmd !== 'string' || cmd.length === 0) return ops;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  if (tokenized.failure) {
    return failedCommandOps(cmd, tokenized.failure, tokenized.parsedUpTo);
  }
  for (const segment of flattenShellSegments(tokenized.segments)) {
    const op = segmentGitOp(segment.words);
    if (op) ops.add(op);
  }
  if (unresolvedMutationReason(tokenized.segments, cmd)) ops.add('unparseable');
  return ops;
}

/**
 * The order the push gate weighs the operations of one command in: a mutation
 * it checks outranks one it does not. Before, `detectGitOp` answered the FIRST
 * operation, so `git commit -m x && git push` read as a commit, which the gate
 * does not check, and the push was waved through (#2081).
 */
const GATE_PRECEDENCE: readonly DetectedGitOp[] = [
  'push',
  'checkout_new_branch',
  'switch_new_branch',
  'unparseable',
  'commit',
];

/**
 * The operation the push gate acts on: the highest of `detectGitOps` in
 * `GATE_PRECEDENCE`, or null when the command runs no git operation. A caller
 * asking whether the command commits reads `detectGitOps(cmd).has('commit')`.
 */
export function detectGitOp(cmd: string): GitOp {
  const ops = detectGitOps(cmd);
  return GATE_PRECEDENCE.find((op) => ops.has(op)) ?? null;
}

/**
 * True when a segment runs `gh pr create` in command position — or when the
 * command could not be tokenized and its raw text mentions one.
 */
export function detectGhPrCreate(cmd: string): boolean {
  if (typeof cmd !== 'string' || cmd.length === 0) return false;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  const segments = tokenized.segments;
  if (!segments) {
    const fragments = failureFragments(cmd, tokenized.parsedUpTo ?? 0);
    return (
      UNPARSEABLE_GH_SCAN.test(cmd) ||
      fragments.some((fragment) => detectGhPrCreate(fragment))
    );
  }
  return flattenShellSegments(segments).some((segment) =>
    isGhPrCreate(segment.words),
  );
}

/** True when the tokenized segment runs `gh pr create`. */
export function isGhPrCreate(words: string[]): boolean {
  const ghIndex = commandWordIndex(words, 'gh');
  if (ghIndex < 0) return false;
  const prIndex = words.indexOf('pr', ghIndex + 1);
  if (prIndex < 0) return false;
  // gh takes `-R` between `pr` and its command: `gh pr -R x create`.
  let next = prIndex + 1;
  while (words[next]?.startsWith('-')) {
    next += words[next] === '-R' || words[next] === '--repo' ? 2 : 1;
  }
  return GH_PR_CREATE.has(words[next] ?? '');
}

// Git operations that MATERIALIZE existing content into the working tree from
// git objects / other refs / stashes — i.e. content that was NOT authored by
// the agent typing this command. The Bash-edit capture must NOT attribute the
// files these touch to the agent: their working-tree mtime becomes "now" (so
// the mtime gate alone would wrongly capture them), but the content came from
// a colleague's branch, a human's stash, an upstream pull, etc.
//
// New-branch creation (`checkout -b` / `switch -c`) is intentionally NOT here —
// it only moves a ref and leaves the working tree unchanged, so it never
// materializes foreign content. Plain `checkout`/`switch`/`restore` (no
// new-branch flag) DO change working-tree files and are treated as
// materializing.
const MATERIALIZING_SUBCOMMANDS = new Set([
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'pull',
  'reset',
  'restore',
]);
const NEW_BRANCH_FLAGS = ['-b', '-B', '-c', '-C'];
/** Words that may name a materializing git subcommand, for runtime commands. */
const MATERIALIZING_WORDS = new Set([
  ...MATERIALIZING_SUBCOMMANDS,
  'stash',
  'checkout',
  'switch',
]);

/**
 * True when a segment whose program or git subcommand is only known at run
 * time may be a materializing git operation (#2081): `$g merge x`,
 * `git $op`, or git under `xargs` with its subcommand on stdin. The capture
 * then skips, the conservative direction.
 */
function mayMaterializeAtRuntime(
  words: string[],
  values: Map<string, string[]>,
): boolean {
  const position = commandPosition(words);
  if (position < 0) return false;
  if (isRuntimeProgram(words[position])) {
    return words
      .slice(position)
      .flatMap((word) => candidateTokens(word, values))
      .some((token) => MATERIALIZING_WORDS.has(token));
  }
  if (commandName(words[position]) !== 'git') return false;
  // Any reason the subcommand is unknown (a variable, xargs, an inline alias)
  // means it may be a merge or a pull.
  return gitSubcommandReason(words, position) !== null;
}

/**
 * True if any segment of the command is a tree-materializing git op (merge,
 * rebase, cherry-pick, revert, pull, reset, restore, stash pop/apply, or a
 * non-new-branch checkout/switch), accounting for `git -C`/`sudo`/`env`
 * prefixes. The capture skips entirely for these so it never credits foreign
 * content (a colleague's branch, a stash, an upstream pull) to the agent.
 *
 * An unreadable command whose text mentions one of those subcommands answers
 * `true`: skipping a capture costs an attribution, crediting a colleague's
 * merged work to the agent is a wrong one.
 */
export function detectTreeMaterializingGitOp(cmd: string): boolean {
  if (typeof cmd !== 'string' || cmd.length === 0) return false;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  if (tokenized.failure === 'too-deep') return true;
  if (tokenized.failure) return UNPARSEABLE_MATERIALIZE_SCAN.test(cmd);
  const flat = flattenShellSegments(tokenized.segments);
  const values = assignedValues(flat);
  if (flat.some(({ words }) => mayMaterializeAtRuntime(words, values))) {
    return true;
  }
  return flat.some(({ words }) => {
    const git = parseGitCommand(words);
    if (!git?.subcommand) return false;
    if (MATERIALIZING_SUBCOMMANDS.has(git.subcommand)) return true;
    if (git.subcommand === 'stash')
      return git.args[0] === 'pop' || git.args[0] === 'apply';
    if (git.subcommand !== 'checkout' && git.subcommand !== 'switch')
      return false;
    return !git.args.some((arg) => NEW_BRANCH_FLAGS.includes(arg));
  });
}

/**
 * True if a `git commit --amend` appears in the command, or if the command is
 * unreadable and its text carries both. `true` makes the capture skip the
 * committed-set synthesis, which is the conservative direction.
 */
export function isAmendCommit(cmd: string): boolean {
  if (typeof cmd !== 'string' || cmd.length === 0) return false;
  const tokenized = tokenizeShellCommandDetailed(cmd);
  if (tokenized.failure === 'too-deep') return true;
  if (tokenized.failure) {
    return UNPARSEABLE_GIT_SCAN.test(cmd) && UNPARSEABLE_AMEND_SCAN.test(cmd);
  }
  return flattenShellSegments(tokenized.segments).some(({ words }) => {
    const git = parseGitCommand(words);
    if (git?.subcommand !== 'commit') return false;
    return git.args.some(
      (arg) => arg === '--amend' || arg.startsWith('--amend='),
    );
  });
}
