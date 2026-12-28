// SPDX-License-Identifier: Apache-2.0

import {
  captureSessionStart,
  startAgentReportSession,
} from '@spellguard/agent-control';
import { drainRenderedMessages } from '@spellguard/coding-agent-core/lib/render-message';
import { runSessionStart } from '../src/hooks/session-start';
import { agentReportProfileForHost } from '../src/lib/agent-report-profile';
import { defaultConfigDir, readConfig } from '../src/lib/config-store';
import { currentHookHost, hostHasOwnAgent } from '../src/lib/hook-host';
import { sessionStartForeignHost } from '../src/lib/host-detection';
import { sessionStartAdditionalContext } from '../src/lib/session-start-hook-output';

async function agentReportSessionStart(stdin: string): Promise<void> {
  try {
    const profile = agentReportProfileForHost(currentHookHost().framework);
    const { config } = readConfig();
    await startAgentReportSession({
      hookInput: stdin,
      configDir: defaultConfigDir(),
      plugin: profile.plugin,
      binary: profile.binary,
      identity:
        config?.agentId && config.agentSecret && config.spellguardBaseUrl
          ? {
              agentId: config.agentId,
              agentSecret: config.agentSecret,
              baseUrl: config.spellguardBaseUrl,
            }
          : null,
    });
  } catch {
    // A session never fails because of its report key.
  }
}

async function main() {
  let stdin = '';
  for await (const chunk of process.stdin) stdin += chunk;
  // A Claude Code install that another host loaded (Grok Build reads Claude
  // Code's plugins) stands down when that host has its own Spellguard agent
  // here: that host's own install starts its session.
  if (currentHookHost().framework === 'claude_code') {
    const foreign = sessionStartForeignHost();
    if (foreign && hostHasOwnAgent(foreign)) process.exit(0);
  }
  // REQ-011.1: SessionStart is the only point that knows this session's
  // NATIVE, resumable id, so capture it into the box-local registry here.
  // Best-effort and bounded: a workstation with no box daemon is the
  // documented common case, and a failed capture must never block a session.
  const sessionCapture = captureSessionStart(
    stdin,
    currentHookHost().framework,
  );

  try {
    // runSessionStart renders its banner to stderr via renderMessage, but
    // Claude Code has NO crisp visible SessionStart→user channel: clean-exit
    // stderr is not shown, `systemMessage` is ignored, and exit code 2 DROPS
    // the hook's output entirely (verified against the real CLI + session
    // transcript, 2026-06-12). The one channel that lands is
    // `additionalContext`, which goes to the MODEL's context — so we forward
    // any user-actionable (error/warn) message there, framed for the model to
    // relay to the user. The git-credential helper is the complementary
    // hard-stop (prints the same message to stderr when git needs the token).
    // ALWAYS exit 0 — exit 2 would discard this stdout.
    await runSessionStart();
    await sessionCapture;
    // #2279: what this session states (model, permission mode), the
    // framework's version, and the report key, registered with the
    // agent's own secret. Bounded and never throws.
    await agentReportSessionStart(stdin);
    const additionalContext = sessionStartAdditionalContext(
      drainRenderedMessages(),
    );
    if (additionalContext) {
      process.stdout.write(
        `${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'SessionStart',
            additionalContext,
          },
        })}\n`,
      );
    }
    process.exit(0);
  } catch (err) {
    process.stderr.write(
      `hook-session-start failed: ${(err as Error)?.message ?? err}\n`,
    );
    process.exit(0);
  }
}

main();
