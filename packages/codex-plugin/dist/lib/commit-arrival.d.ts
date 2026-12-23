export type CommitArrival = 'made' | 'replayed' | 'pulled' | 'unknown';
/** One HEAD reflog line. */
export interface ReflogEntry {
    newSha: string;
    identName: string;
    identEmail: string;
    /** Everything after the tab: `<action>: <text>`. Empty when git wrote none. */
    message: string;
}
/** The parts of a commit the classification reads. */
export interface CommitIdentity {
    authorEmail: string | null;
    committerName: string | null;
    committerEmail: string | null;
}
/** Parse one reflog line, or null when it isn't one. */
export declare function parseReflogLine(line: string): ReflogEntry | null;
type ActionKind = 'made' | 'replayed' | 'pulled' | 'amend' | 'unknown';
/** What a reflog message's action says about the line's new SHA. */
export declare function classifyReflogAction(message: string): ActionKind;
/**
 * How the commit the reflog entry names reached this machine. Null entry:
 * `unknown`. An amend is `made` when the commit's author email is its
 * committer email, otherwise `replayed`, so amending someone else's commit
 * never makes it this machine's own.
 */
export declare function commitArrival(entry: ReflogEntry | null, commit: CommitIdentity): CommitArrival;
/**
 * The first line in the end of the HEAD reflog whose new SHA is `sha`, the
 * one that brought the commit here. A later line for the same SHA (a
 * checkout back to it, a rebase's finish) only moves HEAD to it again. Null
 * when no line names it or the reflog can't be read.
 */
export declare function findReflogEntry(reflogPath: string, sha: string): ReflogEntry | null;
export {};
