export type ReportForge = 'github' | 'gitlab';
export interface ReportRepository {
    forge: ReportForge;
    /** Lowercase hostname. */
    host: string;
    /** Lowercase path, `.git` stripped: `owner/repo` or a nested GitLab path. */
    name: string;
}
/** The hosts a report may name, and the forge each one runs. */
export type ReportHosts = Readonly<Record<string, ReportForge>>;
export declare const DEFAULT_REPORT_HOSTS: ReportHosts;
/**
 * The repository `remoteUrl` names, or null when its host is not one the
 * plugin reports for or the URL names no repository.
 */
export declare function reportRepository(remoteUrl: string, hosts?: ReportHosts): ReportRepository | null;
/** True for a GitHub.com repository, the one `repo_full_name` can name. */
export declare function isGithubComRepository(repository: ReportRepository): boolean;
/** Hook and watcher use the same per-agent scope as the git helper. A grant
 * for another project on the host cannot authorize exporting this commit. */
export declare function grantedGitlabRepository(remoteUrl: string, configDir: string | undefined, agentId: string): ReportRepository | null;
