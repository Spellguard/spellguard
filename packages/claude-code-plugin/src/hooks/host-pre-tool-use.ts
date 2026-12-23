// SPDX-License-Identifier: Apache-2.0

/**
 * PreToolUse for every host this plugin acts for: read the host's payload,
 * run the push gate, and answer in the host's format (`host-output.ts`).
 */

import { defaultConfigDir, readConfig } from '../lib/config-store';
import { rewriteShellToolInput } from '../lib/git-command-prefix';
import { currentHookHost, hostHasOwnAgent } from '../lib/hook-host';
import { adaptHookPayload } from '../lib/hook-payload-adapter';
import { foreignToolHost } from '../lib/host-detection';
import {
  type PreToolUseAnswer,
  allowAnswer,
  denyAnswer,
  rewriteAnswer,
} from '../lib/host-output';
import { normalizeHostPayload } from '../lib/host-payload';
import { runPreToolUse } from './pre-tool-use-observation';

/**
 * The answer for one PreToolUse call. A host without an env file gets each
 * git or gh command back with the Spellguard git wiring in front of it
 * (`git-command-prefix.ts`), once the push gate has let it through.
 */
export async function answerPreToolUse(
  raw: unknown,
): Promise<PreToolUseAnswer> {
  const host = currentHookHost();
  const payload = normalizeHostPayload(raw);
  const toolName = payload.tool_name ?? '';
  const toolInput = payload.tool_input ?? {};
  // A Claude Code install that another host loaded stands down only when the
  // tool name itself identifies that host (never from inherited env vars) and
  // that host has its own Spellguard agent here: the host's own install gates
  // the call against its own credential.
  if (host.framework === 'claude_code') {
    const foreign = foreignToolHost(toolName, toolInput);
    if (foreign && hostHasOwnAgent(foreign)) return allowAnswer();
  }
  const adapted = adaptHookPayload(payload);
  if (!adapted) return allowAnswer();
  const result = await runPreToolUse(adapted);
  if (result && (result as { decision?: string }).decision === 'block') {
    return denyAnswer(
      host,
      (result as { message?: string }).message ??
        'Spellguard blocked this operation.',
    );
  }
  if (host.gitWiring !== 'command_prefix') return allowAnswer();
  const { config } = readConfig();
  if (!config) return allowAnswer();
  const rewritten = rewriteShellToolInput({
    toolName,
    toolInput,
    config,
    configDir: defaultConfigDir(),
    pathSlug: host.pathSlug,
  });
  if (!rewritten) return allowAnswer();
  const rawArgs =
    raw !== null && typeof raw === 'object'
      ? (raw as { toolArgs?: unknown }).toolArgs
      : undefined;
  return rewriteAnswer(host, rewritten, rawArgs);
}
