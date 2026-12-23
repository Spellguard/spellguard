// SPDX-License-Identifier: Apache-2.0

// Commit observation emitter — integrates the diff-overlap attribution
// algorithm, the local edit store, and the commit watcher into a single
// POST to the Spellguard control plane.
//
// Path normalization: the edit store records
// `filePath` workingDir-relative, while the diff provider returns paths
// from git that may carry leading `./` or non-canonical separators. Both
// sides of `computeAttribution`'s input are normalized via posix.normalize
// (after stripping leading `./`) so the line-set lookup keys align.
//
// CRLF/LF normalization: edits written on Windows
// hosts may contain `\r\n` line endings; the diff provider's `addedLines`
// are split on `\n` and never contain `\r`. We strip `\r` from
// `contentAfter` before feeding `computeAttribution`.

import { posix } from 'node:path';
import {
  type AgentReportBody,
  type AgentReportPlugin,
  type FrameworkReportProfile,
  type HookStatedValues,
  buildAgentReport,
  createManagementClient,
  ensureReportKey,
} from '@spellguard/agent-control';
import type { paths } from '@spellguard/management-api-types';
import type { CommitEvent } from '../monitors/commit-watcher';
import {
  type ReportHosts,
  grantedGitlabRepository,
  isGithubComRepository,
  reportRepository,
} from './commit-report-repository';
import { type CommitDiffFile, computeAttribution } from './diff-overlap';
import { contestSettleDelayMs, uncontestedEdits } from './edit-contest';
import type { openEditStore } from './edit-store';
import type { ReportingPlugin } from './reporting-plugin';

// The typed request body for POST /v1/observations/commit, sourced from the
// generated contract so this emitter's wire shape stays pinned to the route's
// Zod schema (`CommitObservationBody`).
type CommitObservationRequestBody = NonNullable<
  paths['/observations/commit']['post']['requestBody']
>['content']['application/json'];

function normalizePath(p: string): string {
  // posix.normalize collapses redundant `./` and double-slashes; we then
  // strip a leading `./` (posix.normalize keeps a single one) so plain
  // relative paths and `./`-prefixed paths share a key.
  return posix.normalize(p).replace(/^\.\//, '');
}

const TOO_LONG_TASK_ID = 'invalid:too_long';

/**
 * The report's `request` (#2275). A watcher never sends a task id; a session
 * task id longer than the route's bound sends a non-UUID sentinel so the
 * server records `not_found` instead of falling back to the agent's owner.
 */
function requestMember(request: {
  context: 'session' | 'watcher';
  taskId: string | null;
}): { context: 'session' | 'watcher'; task_id?: string } {
  if (request.context === 'watcher') return { context: 'watcher' };
  const taskId = request.taskId?.trim() ?? '';
  if (taskId.length === 0) return { context: request.context };
  return {
    context: request.context,
    task_id: taskId.length <= 128 ? taskId : TOO_LONG_TASK_ID,
  };
}

/**
 * The Spellguard task this process was started for, from the environment the
 * task handler set when it started the session (`SPELLGUARD_TASK_ID`), or
 * null. Read on every report, never cached: each framework process carries
 * its own.
 */
export function sessionTaskId(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const value = env.SPELLGUARD_TASK_ID?.trim();
  return value ? value : null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const AGENT_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The signed agent report for this commit (#2279): the framework and plugin
 * versions, the model, the permission mode and the configuration digest,
 * signed with the agent's report key when it has one. Null when the agent's id
 * is an old-style code rather than its UUID, or when anything fails: the
 * commit report itself is never held back for it.
 */
async function agentReportFor(input: {
  apiBase: string;
  agentId: string;
  agentSecret: string;
  fetch: typeof fetch;
  plugin: AgentReportPlugin;
  profile: FrameworkReportProfile;
  configDir: string;
  sessionId: string;
  repoRoot: string;
  repoFullName: string;
  repositoryHost: 'github.com' | 'gitlab.com';
  commitSha: string;
  arrival: CommitEvent['arrival'];
  attribution: {
    agentAttributedLines: number;
    totalChangedLines: number;
    files: number;
  } | null;
  hookStated?: HookStatedValues;
}): Promise<AgentReportBody | null> {
  if (!AGENT_UUID.test(input.agentId)) return null;
  try {
    // Makes and registers the key when the session start could not.
    await ensureReportKey({
      configDir: input.configDir,
      agentId: input.agentId,
      agentSecret: input.agentSecret,
      baseUrl: input.apiBase,
      plugin: input.plugin,
      fetchImpl: input.fetch,
    });
    return await buildAgentReport({
      profile: input.profile,
      configDir: input.configDir,
      agentId: input.agentId,
      sessionId: input.sessionId,
      repoRoot: input.repoRoot,
      hookStated: input.hookStated,
      commit: {
        repositoryHost: input.repositoryHost,
        repoFullName: input.repoFullName,
        commitSha: input.commitSha,
        arrival: input.arrival ?? null,
        attribution: input.attribution,
      },
    });
  } catch (err) {
    console.error('[commit-observation-emitter] agent report not built:', {
      sha: input.commitSha,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** The error code of a refused report, if the answer carried one. */
function refusalCode(error: unknown): string | undefined {
  return (error as { error?: { code?: string } } | undefined)?.error?.code;
}

export async function emitCommitObservation(input: {
  store: ReturnType<typeof openEditStore>;
  diffProvider: (sha: string) => Promise<Record<string, CommitDiffFile>>;
  fetch: typeof fetch;
  apiBase: string;
  agentId: string;
  agentSecret: string;
  workingDir: string;
  remoteUrl: string;
  commitEvent: CommitEvent;
  sessionContext: { sessionId: string; agentId: string };
  /** The plugin sending the report, as the server names frameworks. */
  plugin: ReportingPlugin;
  /**
   * The request the report comes from (#2275): `session` from the hook
   * inside a session, with the Spellguard task the session was started with
   * when it has one; `watcher` from the daemon's commit watcher, which knows
   * no request. The server checks the task and names the requester.
   */
  request: { context: 'session' | 'watcher'; taskId: string | null };
  /** Test seam for the contest settle wait (`contestSettleDelayMs`). */
  sleep?: (ms: number) => Promise<void>;
  /**
   * The plugin's config directory, where its report key lives (#2279). The
   * hook entry points and the daemon pass it. Without it the report carries
   * no agent report, so a caller that doesn't name the directory never makes
   * a key in the person's real one.
   */
  configDir?: string;
  /**
   * How the calling plugin's framework names its versions, model and
   * configuration, for the signed agent report (#2279). Each plugin passes its
   * own; the core carries no framework's profile. Without it the report
   * carries no agent report, as without `configDir`.
   */
  reportProfile?: FrameworkReportProfile;
  /** The model and permission mode the calling hook's input states. */
  hookStated?: HookStatedValues;
  /**
   * The hosts this plugin holds a grant for, and each one's forge (#2282).
   * A commit whose remote is on any other host is not reported. Production callers
   * omit this override and resolve the active grant for the exact project.
   */
  reportHosts?: ReportHosts;
}): Promise<void> {
  // Org scope is derived server-side from the authenticated agent
  // (agent-id + agent-secret); we intentionally do NOT carry an
  // org_id field in the payload.
  // C1 fix: use the canonicalizer (URL-based, host-anchored, alias-checked)
  // instead of the previous substring regex. This rejects evilgithub.com,
  // honors uppercase GITHUB.com, and strips query/credentials cleanly.
  // #2282: a remote on another granted host (GitLab) is reported too, with
  // its forge, host and nested path.
  const repository =
    reportRepository(input.remoteUrl, input.reportHosts) ??
    (input.reportHosts
      ? null
      : grantedGitlabRepository(
          input.remoteUrl,
          input.configDir,
          input.agentId,
        ));
  if (!repository) return; // not a granted host, or unparseable — skip silently
  const githubCom = isGithubComRepository(repository);
  const repoFullName = githubCom
    ? repository.name
    : `${repository.host}/${repository.name}`;

  // C2 fix: wrap the diff provider — transient git failures should not
  // propagate to the watcher (which swallows them with .catch(() => {})).
  let rawCommitDiff: Record<string, CommitDiffFile>;
  try {
    rawCommitDiff = await input.diffProvider(input.commitEvent.sha);
  } catch (err) {
    console.error(
      '[commit-observation-emitter] diffProvider failed:',
      { sha: input.commitEvent.sha, repo_full_name: repoFullName },
      err,
    );
    return;
  }
  const commitDiffByFile: Record<string, CommitDiffFile> = {};
  for (const [k, v] of Object.entries(rawCommitDiff)) {
    commitDiffByFile[normalizePath(k)] = v;
  }

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  // C2 fix: wrap the edit-store query for the same reason as diffProvider.
  // Only the reporting agent's edits count toward its share. Claude Code and
  // Codex share the edit store, and reading every agent's rows credited one
  // agent's lines to the other's commits (#2075).
  // An inferred (Bash-capture) row that another agent's edit to the same file
  // contests gives no credit: the change may be theirs (#2082).
  let edits: Awaited<ReturnType<typeof input.store.queryByDir>>;
  try {
    const agentId = input.sessionContext.agentId;
    const spansNow = () =>
      input.store.querySpansAllAgents({
        workingDir: input.workingDir,
        sinceIso,
      });
    const own = await input.store.queryByDir({
      workingDir: input.workingDir,
      agentId,
      sinceIso,
    });
    let spans = await spansNow();
    const delay = contestSettleDelayMs(own, spans, agentId, Date.now());
    if (delay > 0) {
      await (input.sleep ?? defaultSleep)(delay);
      spans = await spansNow();
    }
    edits = uncontestedEdits(own, spans);
  } catch (err) {
    console.error(
      '[commit-observation-emitter] store.queryByDir failed:',
      { sha: input.commitEvent.sha, repo_full_name: repoFullName },
      err,
    );
    return;
  }
  const agentEditsByFile: Record<
    string,
    { contentBefore: string; contentAfter: string; timestamp: string }[]
  > = {};
  for (const e of edits) {
    const key = normalizePath(e.filePath);
    agentEditsByFile[key] ??= [];
    agentEditsByFile[key].push({
      // Carry contentBefore through to computeAttribution so it
      // can derive "lines this edit actually added" (and not over-attribute
      // boilerplate the agent merely preserved).
      contentBefore: e.contentBefore.replace(/\r\n/g, '\n'),
      contentAfter: e.contentAfter.replace(/\r\n/g, '\n'),
      timestamp: e.timestamp,
    });
  }

  const attribution = computeAttribution({
    commitDiffByFile,
    agentEditsByFile,
  });

  // The emitter must NOT short-circuit on overallPercentage===0, which would
  // drop the "developer reviewed the agent's work and hand-committed locally"
  // case — exactly the audience this feature exists to serve. The commit must
  // still arrive so commits.plugin_observed
  // flips true (and the author/committer metadata lands) even when no agent
  // attribution attaches. We omit agent_id + agent_attribution from the
  // payload when overall is 0% so the server skips the attribution upsert
  // entirely instead of writing a misleading 0% row.
  const hasAgentAttribution = attribution.overallPercentage > 0;
  const payload: Record<string, unknown> = {
    kind: 'commit_observation',
    commit_sha: input.commitEvent.sha,
    // A GitHub.com report keeps the `repo_full_name` every server reads. Any
    // other names its forge, host and path in `repository`, which a server
    // from before #2282 refuses rather than misfiling under GitHub.
    ...(githubCom
      ? { repo_full_name: repository.name }
      : { repository: { ...repository } }),
    branch: input.commitEvent.branch,
    parent_sha: input.commitEvent.parentSha,
    // `parentShas` carries every parent for merge commits, alongside
    // `parent_sha`, so the server endpoint can record all parents.
    parent_shas: input.commitEvent.parentShas,
    authored_at: input.commitEvent.authoredAt,
    // Author/committer metadata flows through the plugin path so
    // the activity feed can render meaningful "by <name>" text on commits
    // that never get audit-log expansion (e.g. SSH push from a non-Enterprise
    // org). Read from the local git via readCommitMeta in commit-watcher.
    author_name: input.commitEvent.authorName,
    author_email: input.commitEvent.authorEmail,
    committed_at: input.commitEvent.committedAt,
    committer_name: input.commitEvent.committerName,
    committer_email: input.commitEvent.committerEmail,
    message: input.commitEvent.message,
    session_id: input.sessionContext.sessionId,
    // How the commit reached this machine, and which plugin says so (#2283).
    // The server counts a report against the unregistered-agent rule only
    // when this machine made the commit.
    arrival: input.commitEvent.arrival,
    plugin: input.plugin,
  };
  // Every caller states one; a caller that doesn't sends no request, as a
  // plugin from before #2275 did.
  if (input.request) payload.request = requestMember(input.request);
  if (hasAgentAttribution) {
    payload.agent_id = input.sessionContext.agentId;
    payload.agent_attribution = {
      overall_percentage: attribution.overallPercentage,
      agent_attributed_lines: attribution.agentAttributedLines,
      total_changed_lines: attribution.totalChangedLines,
      // Server schema is z.array(PerFileAttributionEntry) keyed on
      // `path`. The diff-overlap algorithm returns Record<path, ...> for
      // O(1) lookup; convert here at the wire boundary.
      per_file: Object.entries(attribution.perFile).map(([path, v]) => ({
        path,
        agentLines: v.attributedLines,
        totalLines: v.totalLines,
        percentage: v.percentage,
      })),
    };
  }

  // #2279: the signed agent report, in its own member. Built after the body
  // so it signs the exact host and path in the body. The local storage
  // key includes the host for GitLab and is not the wire path.
  const agentReport =
    !input.configDir ||
    !input.reportProfile ||
    (repository.host !== 'github.com' && repository.host !== 'gitlab.com')
      ? null
      : await agentReportFor({
          apiBase: input.apiBase,
          agentId: input.agentId,
          agentSecret: input.agentSecret,
          fetch: input.fetch,
          // Only a framework that signs agent reports passes a profile, and
          // the profile names it.
          plugin: input.reportProfile.plugin,
          profile: input.reportProfile,
          configDir: input.configDir,
          sessionId: input.sessionContext.sessionId,
          repoRoot: input.workingDir,
          repositoryHost: repository.host,
          repoFullName: repository.name,
          commitSha: input.commitEvent.sha,
          arrival: input.commitEvent.arrival,
          attribution: hasAgentAttribution
            ? {
                agentAttributedLines: attribution.agentAttributedLines,
                totalChangedLines: attribution.totalChangedLines,
                files: Object.keys(attribution.perFile).length,
              }
            : null,
          hookStated: input.hookStated,
        });
  if (agentReport) payload.agent_report = agentReport;

  // C2 fix: previously this was a bare `await input.fetch(...)`. A non-2xx
  // response succeeded silently (no res.ok check) and any network error
  // bubbled up into the commit watcher's `.catch(() => {})`, so every
  // failure mode resulted in silent data loss. Now: try/catch, status
  // check, structured log without leaking the bearer token. (A retry
  // queue for lost observations is a possible future enhancement.)
  // `input.apiBase` is the origin (no `/v1`); the typed client appends `/v1`
  // and the `/observations/commit` path, matching the legacy URL exactly.
  const api = createManagementClient({
    baseUrl: input.apiBase,
    agentId: input.agentId,
    agentSecret: input.agentSecret,
    fetchImpl: input.fetch,
  });
  try {
    // `payload` is assembled as a Record (conditional agent_* fields), so cast
    // to the typed request body at the wire boundary. The fields written above
    // match `CommitObservationRequestBody` exactly.
    let { error, response } = await api.POST('/observations/commit', {
      body: payload as CommitObservationRequestBody,
    });
    // #2279 (lead decision D43.9): a refused agent report must not lose the
    // commit report. Send it once more, unsigned when the signature was
    // refused, and without the agent report when its text was or the server
    // refused the body (a server from before #2279 knows no agent_report), so
    // the commit is still stored. A second refusal is logged like any other.
    const code =
      response.status === 422 || response.status === 400
        ? (refusalCode(error) ?? 'validation_error')
        : undefined;
    if (
      agentReport &&
      (code === 'report_signature_invalid' ||
        code === 'agent_report_mismatch' ||
        response.status === 400)
    ) {
      console.error('[commit-observation-emitter] agent report refused:', {
        code,
        sha: input.commitEvent.sha,
        repo_full_name: repoFullName,
      });
      const retryPayload =
        code === 'report_signature_invalid'
          ? { ...payload, agent_report: { text: agentReport.text } }
          : (({ agent_report: _dropped, ...rest }) => rest)(payload);
      ({ error, response } = await api.POST('/observations/commit', {
        body: retryPayload as CommitObservationRequestBody,
      }));
    }
    if (error) {
      console.error('[commit-observation-emitter] POST failed:', {
        status: response.status,
        sha: input.commitEvent.sha,
        repo_full_name: repoFullName,
      });
      return;
    }
  } catch (err) {
    console.error(
      '[commit-observation-emitter] POST failed:',
      { sha: input.commitEvent.sha, repo_full_name: repoFullName },
      err,
    );
    return;
  }
}
