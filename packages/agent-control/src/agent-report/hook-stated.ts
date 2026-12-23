// SPDX-License-Identifier: Apache-2.0

/**
 * Values a framework's own hook input states about the session: the model and
 * the permission mode (#2279, internal design notes, "Fields").
 *
 * A hook that sees them records them for its session, so a later hook of the
 * same session that doesn't carry them, such as a PostToolUse without a
 * `model`, still reports what the framework stated. Only these two values are
 * kept, never the rest of the hook input.
 */

import { join } from 'node:path';
import { readOwnerOnlyFile, writeOwnerOnlyFileAtomic } from './report-key';

const FILE = 'agent-report-sessions.json';
/** Sessions kept. The oldest are dropped first. */
const KEEP = 32;
/** The longest value kept: the report bounds what it sends anyway. */
const VALUE_MAX = 256;

export interface HookStatedValues {
  model: string | null;
  permissionMode: string | null;
}

interface SessionEntry extends HookStatedValues {
  at: string;
}

function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > VALUE_MAX) return null;
  return trimmed;
}

/**
 * The model and permission mode a hook's input states, if any. Accepts the
 * field names Claude Code and Codex use: `model` (a string, or an object with
 * an `id` or `name`) and `permission_mode`.
 */
export function hookStatedValues(input: unknown): HookStatedValues {
  if (!input || typeof input !== 'object') {
    return { model: null, permissionMode: null };
  }
  const record = input as Record<string, unknown>;
  let model = clean(record.model);
  if (model === null && record.model && typeof record.model === 'object') {
    const m = record.model as Record<string, unknown>;
    model = clean(m.id) ?? clean(m.name);
  }
  return { model, permissionMode: clean(record.permission_mode) };
}

function readSessions(configDir: string): Record<string, SessionEntry> {
  try {
    const parsed = JSON.parse(
      readOwnerOnlyFile(join(configDir, FILE)),
    ) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, SessionEntry>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Record what a hook's input stated for its session. A value the input
 * doesn't carry keeps the one recorded earlier in the session.
 */
export function recordHookStatedValues(
  configDir: string,
  sessionId: string | null | undefined,
  values: HookStatedValues,
  now: () => Date = () => new Date(),
): void {
  if (!sessionId || (values.model === null && values.permissionMode === null)) {
    return;
  }
  try {
    const sessions = readSessions(configDir);
    const before = sessions[sessionId];
    sessions[sessionId] = {
      model: values.model ?? before?.model ?? null,
      permissionMode: values.permissionMode ?? before?.permissionMode ?? null,
      at: now().toISOString(),
    };
    const kept = Object.entries(sessions)
      .sort((a, b) => (a[1].at < b[1].at ? 1 : -1))
      .slice(0, KEEP);
    writeOwnerOnlyFileAtomic(
      configDir,
      FILE,
      `${JSON.stringify(Object.fromEntries(kept))}\n`,
    );
  } catch {
    // Best effort: a report without these falls back to the settings.
  }
}

/** What hooks of this session stated, or nulls. */
export function readHookStatedValues(
  configDir: string,
  sessionId: string | null | undefined,
): HookStatedValues {
  if (!sessionId) return { model: null, permissionMode: null };
  const entry = readSessions(configDir)[sessionId];
  return {
    model: clean(entry?.model),
    permissionMode: clean(entry?.permissionMode),
  };
}
