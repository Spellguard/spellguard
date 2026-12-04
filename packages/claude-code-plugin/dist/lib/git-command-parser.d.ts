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
export type GitOp = 'push' | 'checkout_new_branch' | 'switch_new_branch' | 'commit'
/**
 * The parser cannot tell what the command runs, and it may run a git
 * mutation: it could not be tokenized and its text mentions one, or a
 * segment's program or subcommand is only known at run time (#2081).
 */
 | 'unparseable' | null;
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
/**
 * Why a command could not be read: `syntax` (an unterminated quote or
 * substitution, which the shell itself would reject too) or `too-deep`
 * (valid, but nested past what the parser follows).
 */
export type TokenizeFailure = 'syntax' | 'too-deep';
export type TokenizeResult = {
    segments: ShellSegment[];
    failure?: undefined;
} | {
    segments?: undefined;
    failure: TokenizeFailure;
    /**
     * Where the text read cleanly up to: just past the last top-level line
     * break (and the heredoc bodies it ended) before the failure. The text
     * before it tokenizes on its own. Zero when no line did.
     */
    parsedUpTo?: number;
};
/**
 * True for a short-option cluster that carries `flag`: `-c`, `-lc`, `-cl`,
 * `-Oc` for `c`. Same as /^-[A-Za-z]*<flag>[A-Za-z]*$/.
 */
export declare function clusterHasFlag(word: string, flag: string): boolean;
/**
 * The text after `flag` in a short-option cluster, with the option's value
 * attached (`-Sgit push`, `-qcgit push`), or null when the word carries no
 * such flag. `last` takes the last `flag` among the letters after `-`, as the
 * greedy /^-[A-Za-z]*<flag>(.*)$/ does; `first` takes the first, as the lazy
 * /^-[A-Za-z]*?<flag>(.*)$/ does. Either pattern fails when the text after the
 * flag holds a line terminator, which `.` does not match, so this does too.
 */
export declare function clusterFlagValue(word: string, flag: string, which: 'first' | 'last'): string | null;
/**
 * Tokenize a shell command into separator-delimited segments of words.
 *
 * Returns `null` when the command cannot be tokenized. Callers must treat
 * `null` as "I do not know what this runs" and fail closed;
 * `tokenizeShellCommandDetailed` says why.
 */
export declare function tokenizeShellCommand(command: string): ShellSegment[] | null;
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
export declare function tokenizeShellCommandDetailed(command: string, depth?: number): TokenizeResult;
/** Operators that end a `case` branch; a pattern follows each. */
export declare const CASE_BRANCH_ENDS: ReadonlySet<string>;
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
export declare function commandWordIndex(words: string[], name: string): number;
/**
 * How `xargs` feeds the command, when it is a prefix: `append` adds words read
 * from stdin after the visible ones; `replace` (`-I`, `-i`, `--replace`)
 * substitutes them for a placeholder anywhere in the command.
 */
export type XargsMode = 'none' | 'append' | 'replace';
/** How `xargs` feeds the segment's command; `none` when it doesn't. */
export declare function segmentXargsMode(words: string[]): XargsMode;
/**
 * The `NAME=value` assignments a segment makes for its command, through
 * leading assignments or an `env` prefix: `GH_REPO=x gh …`,
 * `env GIT_DIR=/y git …`.
 */
export declare function segmentAssignments(words: string[]): Map<string, string>;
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
export declare function parseGitCommand(words: string[]): GitCommandHead | null;
/** Every segment, including those inside unwrapped `-c` payloads, however deep. */
export declare function flattenShellSegments(segments: ShellSegment[]): ShellSegment[];
/**
 * Every name the command assigns anywhere, by `x=…` in any position (an
 * `export x=…` included). A push or `gh` call can be redirected by one set
 * earlier in the command, not only by its own prefix.
 */
export declare function assignedNames(segments: ShellSegment[]): Set<string>;
/**
 * The index of the first of `names` in command position when this shell runs
 * it, past assignments, opening reserved words and the in-shell prefixes
 * `command`, `builtin` and `time`; -1 otherwise, and `UNKNOWN_IN_SHELL`
 * when such a prefix carries an option it may not take. Behind any other
 * prefix (`env`, `sudo`, `timeout`) the name runs as a program in a child
 * process.
 */
export declare function inShellCommandIndex(words: string[], names: ReadonlySet<string>): number;
/** `inShellCommandIndex` cannot tell whether the name runs. */
export declare const UNKNOWN_IN_SHELL = -2;
/** True when the command defines a shell function. */
export declare function definesFunction(segments: ShellSegment[]): boolean;
/** The `xargs -I` placeholder of the segment's command, if any. */
export declare function segmentXargsReplaceString(words: string[]): string | null;
/**
 * Why the segment changes git configuration or a remote, or null: a later
 * push in the same command may write somewhere the configuration read before
 * the command ran does not say (#2081).
 */
export declare function gitConfigWriteReason(words: string[]): string | null;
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
export declare function unresolvedMutationReason(segments: ShellSegment[], command?: string): string | null;
/** A git operation `detectGitOps` can report. */
export type DetectedGitOp = Exclude<GitOp, null>;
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
export declare function detectGitOps(cmd: string): ReadonlySet<DetectedGitOp>;
/**
 * The operation the push gate acts on: the highest of `detectGitOps` in
 * `GATE_PRECEDENCE`, or null when the command runs no git operation. A caller
 * asking whether the command commits reads `detectGitOps(cmd).has('commit')`.
 */
export declare function detectGitOp(cmd: string): GitOp;
/**
 * True when a segment runs `gh pr create` in command position — or when the
 * command could not be tokenized and its raw text mentions one.
 */
export declare function detectGhPrCreate(cmd: string): boolean;
/** True when the tokenized segment runs `gh pr create`. */
export declare function isGhPrCreate(words: string[]): boolean;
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
export declare function detectTreeMaterializingGitOp(cmd: string): boolean;
/**
 * True if a `git commit --amend` appears in the command, or if the command is
 * unreadable and its text carries both. `true` makes the capture skip the
 * committed-set synthesis, which is the conservative direction.
 */
export declare function isAmendCommit(cmd: string): boolean;
