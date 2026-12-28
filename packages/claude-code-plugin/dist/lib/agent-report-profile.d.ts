import type { ConfigurationSource, FrameworkReportProfile } from '@spellguard/agent-control';
import type { HookHostFramework } from './hook-host';
/** A JSON file: parsed, `null` when absent, `'unreadable'` otherwise. */
export declare function readJsonSource(path: string | null): ConfigurationSource;
/** A plain UTF-8 text config file (e.g. Markdown/YAML instructions): string, `null` when absent, `'unreadable'` otherwise. */
export declare function readTextSource(path: string | null): ConfigurationSource;
export declare const AGENT_REPORT_PROFILE: FrameworkReportProfile;
/** The signed agent-report profile for one host this shared plugin acts for. */
export declare function agentReportProfileForHost(host: HookHostFramework): FrameworkReportProfile;
