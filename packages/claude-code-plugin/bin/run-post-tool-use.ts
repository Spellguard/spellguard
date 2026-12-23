// SPDX-License-Identifier: Apache-2.0

import { hookStatedValues } from '@spellguard/agent-control';
import { runPostToolUse } from '../src/hooks/post-tool-use-observation';
import { defaultConfigDir } from '../src/lib/config-store';
import { currentHookHost, hostHasOwnAgent } from '../src/lib/hook-host';
import { adaptHookPayload } from '../src/lib/hook-payload-adapter';
import { foreignToolHost } from '../src/lib/host-detection';
import { normalizeHostPayload } from '../src/lib/host-payload';
import { flushSecretScanSpool } from '../src/lib/push-secret-scan';

async function main() {
  let stdin = '';
  for await (const chunk of process.stdin) stdin += chunk;

  try {
    const raw = stdin ? JSON.parse(stdin) : {};
    const payload = normalizeHostPayload(raw);
    // A Claude Code install another host loaded stands down only when the tool
    // name itself identifies that host (never from inherited env vars) and that
    // host has its own Spellguard agent here, which records the call itself.
    if (currentHookHost().framework === 'claude_code') {
      const foreign = foreignToolHost(
        payload.tool_name ?? '',
        payload.tool_input ?? {},
      );
      if (foreign && hostHasOwnAgent(foreign)) {
        process.stdout.write('{}\n');
        return;
      }
    }
    const adapted = adaptHookPayload(payload);
    if (!adapted) {
      if (process.env.SPELLGUARD_HOOK_TRACE) {
        process.stderr.write('[trace] adapter returned null\n');
      }
      // Plugin not yet bootstrapped — emit no-op response so Claude Code
      // continues without surfacing an error to the user.
      process.stdout.write('{}\n');
      return;
    }
    if (process.env.SPELLGUARD_HOOK_TRACE) {
      process.stderr.write(
        `[trace] adapted: toolName=${adapted.toolName} cwd=${adapted.cwd} agent=${adapted.agentId.slice(0, 8)} endpoint=${adapted.endpoint} remoteUrl=${adapted.remoteUrl}\n`,
      );
    }
    // #2279: the model and permission mode this hook input states.
    const result = await runPostToolUse({
      ...adapted,
      hookStated: hookStatedValues(raw),
      reportConfigDir: defaultConfigDir(),
    });
    // After a push, send the secret scan reports a failed send left in the
    // spool (#2277): at most 50, for at most one second.
    if (adapted.githubPushes?.length) {
      await flushSecretScanSpool({
        baseUrl: adapted.endpoint.replace(/\/v1\/observations\/?$/, ''),
        agentId: adapted.agentId,
        agentSecret: adapted.agentSecret,
      }).catch(() => null);
    }
    if (process.env.SPELLGUARD_HOOK_TRACE) {
      process.stderr.write(
        `[trace] runPostToolUse result: ${JSON.stringify(result).slice(0, 200)}\n`,
      );
    }
    // PostToolUse always returns `{}` — the plugin's internal result shape
    // (`{decision: 'allow', observation}` or `{decision: 'skip'}`) is for
    // in-process consumers, not for Claude Code's hook-output schema. The
    // observation has already been emitted as a side-effect (POST
    // /v1/observations) and the edit-store has already been written; the
    // hook output itself should be "no opinion" so Claude Code proceeds.
    // Returning the plugin's raw decision triggers "Hook JSON output
    // validation failed" because Claude Code's current schema doesn't
    // recognize `decision: 'allow'` or top-level `observation` fields.
    //
    // The one exception: another host's commit that was not captured
    // (#2088). `systemMessage` is the hook-output field a host shows the
    // user; it is only ever emitted for a host other than Claude Code.
    if (result.decision === 'unsupported_host') {
      process.stderr.write(`${result.message}\n`);
      process.stdout.write(
        `${JSON.stringify({ systemMessage: result.message })}\n`,
      );
      return;
    }
    process.stdout.write('{}\n');
  } catch (err) {
    process.stderr.write(
      `hook-post-tool-use failed: ${(err as Error)?.message ?? err}\n`,
    );
    process.stdout.write('{}\n');
    process.exit(0);
  }
}

main();
