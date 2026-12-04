import type { CommitEvent } from '../monitors/commit-watcher';
import { type CommitDiffFile } from './diff-overlap';
import type { openEditStore } from './edit-store';
export declare function emitCommitObservation(input: {
    store: ReturnType<typeof openEditStore>;
    diffProvider: (sha: string) => Promise<Record<string, CommitDiffFile>>;
    fetch: typeof fetch;
    apiBase: string;
    agentId: string;
    agentSecret: string;
    workingDir: string;
    remoteUrl: string;
    commitEvent: CommitEvent;
    sessionContext: {
        sessionId: string;
        agentId: string;
    };
    /** Test seam for the contest settle wait (`contestSettleDelayMs`). */
    sleep?: (ms: number) => Promise<void>;
}): Promise<void>;
