// SPDX-License-Identifier: Apache-2.0

/**
 * The plugins that report commits and blocked pushes, as the server names
 * them (`COMMIT_REPORTING_PLUGINS` in the management worker). Claude Code and
 * Codex have plugins of their own; Grok Build, Oh My Pi and Copilot report
 * through the Claude Code plugin acting for them (`hook-host.ts`).
 *
 * Agent reports, the signed statements of model and settings, are narrower:
 * only Claude Code and Codex sign them (`AgentReportPlugin`).
 */
export type ReportingPlugin =
  | 'claude_code'
  | 'codex'
  | 'grok_build'
  | 'oh_my_pi'
  | 'copilot';
