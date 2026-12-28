// SPDX-License-Identifier: Apache-2.0

/**
 * Spellguard for Oh My Pi.
 *
 * Oh My Pi runs extensions, not hook processes, so this extension runs the
 * plugin's hooks for it: `bin/hook-host oh_my_pi <hook>`, with a Claude Code
 * shaped payload on stdin. `spellguard setup oh-my-pi` writes the extension
 * entry `~/.omp/agent/extensions/spellguard/index.js`, which re-exports this
 * file from the plugin checkout it keeps at `~/.omp/spellguard-plugin`.
 *
 * - `session_start` starts the agent's session: config, credential daemon.
 * - `tool_call` on the `bash` tool runs the push gate. It returns `block`
 *   with the reason, or `input` with the command prefixed by the Spellguard
 *   git wiring (`src/lib/git-command-prefix.ts`): Oh My Pi's shell does not
 *   inherit a session environment, so the wiring travels with the command.
 * - `tool_result` on `bash` records commits and bash edits, and on `write` /
 *   `edit` records structured edits into Spellguard's edit store so
 *   diff-overlap attributes commits authored through Oh My Pi's native file
 *   tools.
 *
 * Plain JavaScript with no dependencies, so Oh My Pi loads it as it is.
 */

import { spawn } from 'node:child_process';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK_HOST = join(PLUGIN_ROOT, 'bin', 'hook-host');

/** Under Oh My Pi's own 30-second limit, which blocks the call when it runs out. */
const PRE_TOOL_USE_TIMEOUT_MS = 25_000;
const SESSION_START_TIMEOUT_MS = 30_000;
const POST_TOOL_USE_TIMEOUT_MS = 10_000;

/** `git` or `gh` as a word, as `git-command-prefix.ts` reads it. */
const RUNS_GIT_OR_GH = /(^|[^A-Za-z0-9_.-])(git|gh)([^A-Za-z0-9_-]|$)/;

/** Virtual tool schemes (`local://`, `proc://`, `memory://`) are not repo files. */
const URI_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

function toolNameOf(event) {
  const name = event?.toolName ?? event?.name ?? '';
  return typeof name === 'string' ? name : '';
}

function shellToolName(event) {
  const name = toolNameOf(event);
  return name === 'bash' ? name : null;
}

function resolveFilePath(cwd, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath || URI_SCHEME.test(rawPath)) {
    return null;
  }
  return isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
}

function wholeFileWritePayload(base, filePath, newText, oldText, op) {
  let toolResponse;
  if (typeof oldText === 'string') {
    toolResponse = { originalFile: oldText };
  } else if (op === 'create') {
    toolResponse = { type: 'create' };
  }
  return {
    ...base,
    tool_name: 'Write',
    tool_input: { file_path: filePath, content: newText },
    tool_response: toolResponse,
  };
}

function writePayloads(base, event, cwd, input) {
  if (event?.isError === true) return [];
  const filePath = resolveFilePath(cwd, input.path ?? input.file_path);
  if (!filePath || typeof input.content !== 'string') return [];
  return [
    {
      ...base,
      tool_name: 'Write',
      tool_input: { file_path: filePath, content: input.content },
      tool_response: undefined,
    },
  ];
}

function perFileEditPayloads(base, cwd, entries) {
  const payloads = [];
  for (const entry of entries) {
    if (!entry || entry.isError === true || entry.op === 'delete') continue;
    const filePath = resolveFilePath(cwd, entry.move ?? entry.path);
    if (!filePath || typeof entry.newText !== 'string') continue;
    payloads.push(
      wholeFileWritePayload(
        base,
        filePath,
        entry.newText,
        entry.oldText,
        entry.op,
      ),
    );
  }
  return payloads;
}

function singleEditPayloads(base, event, cwd, input, details) {
  // A partially rejected edit still lands `details.diff`; a hard error does not.
  const hasDiff = typeof details?.diff === 'string' && details.diff.length > 0;
  if ((event?.isError === true && !hasDiff) || details?.op === 'delete') {
    return [];
  }
  const filePath = resolveFilePath(
    cwd,
    details?.move ?? details?.path ?? input.path ?? input.file_path,
  );
  if (!filePath) return [];
  if (typeof details?.newText === 'string') {
    return [
      wholeFileWritePayload(
        base,
        filePath,
        details.newText,
        details.oldText,
        details.op,
      ),
    ];
  }
  // Fallback when whole-file snapshots were pruned or omitted (replace mode).
  const oldString = input.old_text ?? input.oldText ?? input.old_string;
  const newString = input.new_text ?? input.newText ?? input.new_string;
  if (typeof oldString !== 'string' || typeof newString !== 'string') return [];
  return [
    {
      ...base,
      tool_name: 'Edit',
      tool_input: {
        file_path: filePath,
        old_string: oldString,
        new_string: newString,
        replace_all: Boolean(input.all ?? input.replace_all),
      },
      tool_response: undefined,
    },
  ];
}

function editPayloads(base, event, cwd, input) {
  const details =
    event?.details !== null && typeof event?.details === 'object'
      ? event.details
      : null;
  if (Array.isArray(details?.perFileResults)) {
    return perFileEditPayloads(base, cwd, details.perFileResults);
  }
  return singleEditPayloads(base, event, cwd, input, details);
}

/**
 * Translate one Oh My Pi `tool_result` event into zero or more Claude Code
 * shaped `PostToolUse` hook payloads. `bash` forwards verbatim; `write` and
 * `edit` (including multi-file `perFileResults` edits) map onto `Write`/`Edit`
 * so `recordEditFromToolUse` persists them in the local edit store.
 */
export function postToolUsePayloads(event, ctx) {
  const name = toolNameOf(event);
  if (name !== 'bash' && name !== 'write' && name !== 'edit') return [];
  const cwd = cwdOf(ctx);
  const input = toolInputOf(event);
  const base = {
    hook_event_name: 'PostToolUse',
    session_id: sessionIdOf(ctx),
    cwd,
    tool_use_id: event?.toolCallId ?? event?.id,
  };
  if (name === 'bash') {
    return [
      {
        ...base,
        tool_name: 'bash',
        tool_input: input,
        tool_response: event?.isError ? { error: true } : event?.content,
      },
    ];
  }
  if (name === 'write') return writePayloads(base, event, cwd, input);
  return editPayloads(base, event, cwd, input);
}

function toolInputOf(event) {
  const input = event?.input ?? event?.args;
  return input !== null && typeof input === 'object' && !Array.isArray(input)
    ? input
    : {};
}

function sessionIdOf(ctx) {
  try {
    const id = ctx?.sessionManager?.getSessionId?.();
    if (typeof id === 'string' && id) return id;
  } catch {
    // Fall through to the environment.
  }
  return process.env.PI_SESSION_ID ?? '';
}

function cwdOf(ctx) {
  return typeof ctx?.cwd === 'string' && ctx.cwd ? ctx.cwd : process.cwd();
}

/**
 * Run one hook. Resolves with its stdout, or null when it could not run or ran
 * out of time.
 */
function runHook(hook, payload, timeoutMs) {
  return new Promise((resolvePromise) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(value);
    };
    let child;
    try {
      child = spawn('sh', [HOOK_HOST, 'oh_my_pi', hook], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
      });
    } catch {
      done(null);
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done(null);
    }, timeoutMs);
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', () => {});
    child.on('error', () => done(null));
    child.on('close', () => done(stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

function parseAnswer(stdout) {
  if (typeof stdout !== 'string') return null;
  const line = stdout.trim().split('\n').pop();
  if (!line) return null;
  try {
    const value = JSON.parse(line);
    return value !== null && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** What the `tool_call` handler returns for a pre-tool-use answer. */
export function toolCallResult(answer, command, input) {
  if (answer === null) {
    // The gate did not answer. A git or gh command may be a push, so it
    // does not run; anything else goes ahead, as it would without Spellguard.
    return RUNS_GIT_OR_GH.test(command)
      ? {
          block: true,
          reason:
            'Spellguard could not check this git command in time, so it did not run. Try again.',
        }
      : undefined;
  }
  if (answer.block === true) {
    return {
      block: true,
      reason:
        typeof answer.reason === 'string'
          ? answer.reason
          : 'Spellguard blocked this operation.',
    };
  }
  if (answer.input !== null && typeof answer.input === 'object') {
    return { input: { ...input, ...answer.input } };
  }
  return undefined;
}

function modelOf(ctx) {
  const m = ctx?.model;
  if (typeof m === 'string' && m.trim()) return m.trim();
  if (m && typeof m === 'object') {
    const id = m.id ?? m.name;
    if (typeof id === 'string' && id.trim()) return id.trim();
  }
  return undefined;
}

function permissionModeOf(ctx) {
  const mode = ctx?.permissionMode ?? ctx?.permissions?.mode;
  return typeof mode === 'string' && mode.trim() ? mode.trim() : undefined;
}

export default function spellguard(pi) {
  pi.on('session_start', async (_event, ctx) => {
    const model = modelOf(ctx);
    const permissionMode = permissionModeOf(ctx);
    await runHook(
      'session-start',
      {
        hook_event_name: 'SessionStart',
        session_id: sessionIdOf(ctx),
        cwd: cwdOf(ctx),
        ...(model ? { model } : {}),
        ...(permissionMode ? { permission_mode: permissionMode } : {}),
      },
      SESSION_START_TIMEOUT_MS,
    );
  });

  pi.on('tool_call', async (event, ctx) => {
    const toolName = shellToolName(event);
    if (!toolName) return undefined;
    const input = toolInputOf(event);
    const command = typeof input.command === 'string' ? input.command : '';
    const stdout = await runHook(
      'pre-tool-use',
      {
        hook_event_name: 'PreToolUse',
        session_id: sessionIdOf(ctx),
        cwd: cwdOf(ctx),
        tool_name: toolName,
        tool_input: input,
        tool_use_id: event?.toolCallId ?? event?.id,
      },
      PRE_TOOL_USE_TIMEOUT_MS,
    );
    return toolCallResult(parseAnswer(stdout), command, input);
  });

  pi.on('tool_result', async (event, ctx) => {
    const payloads = postToolUsePayloads(event, ctx);
    for (const payload of payloads) {
      await runHook('post-tool-use', payload, POST_TOOL_USE_TIMEOUT_MS);
    }
    return undefined;
  });
}
