import type { ConfigurationSource, FrameworkReportProfile } from '@spellguard/agent-control';
/** A JSON file: parsed, `null` when absent, `'unreadable'` otherwise. */
export declare function readJsonSource(path: string | null): ConfigurationSource;
export declare const AGENT_REPORT_PROFILE: FrameworkReportProfile;
