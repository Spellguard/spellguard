import type { ConfigurationSource, FrameworkReportProfile } from '@spellguard/agent-control';
/** A TOML file: parsed, `null` when absent, `'unreadable'` otherwise. */
export declare function readTomlSource(path: string | null): ConfigurationSource;
export declare const AGENT_REPORT_PROFILE: FrameworkReportProfile;
