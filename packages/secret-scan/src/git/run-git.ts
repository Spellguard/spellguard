// SPDX-License-Identifier: Apache-2.0

import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

/**
 * Runs git for the scanner with settings the user's and the repository's
 * configuration can't change (internal design notes, section 2,
 * "Fixed git options"), under one deadline for the whole scan.
 */

/** Configuration every scanner git command overrides. */
const FIXED_CONFIG = [
  'core.quotePath=false',
  'color.ui=never',
  'diff.noprefix=false',
  'diff.mnemonicPrefix=false',
  'diff.relative=false',
  'diff.suppressBlankEmpty=false',
  'log.showSignature=false',
  'log.showRoot=true',
];

/** Environment that would change what the scanner's git prints. */
const DROPPED_ENV = ['GIT_EXTERNAL_DIFF', 'GIT_DIFF_OPTS', 'GIT_PAGER'];

export interface GitRunOptions {
  cwd: string;
  /** The environment git runs with; the process's own when absent. */
  env?: NodeJS.ProcessEnv;
  /** Epoch milliseconds after which git is stopped. */
  deadline: number;
  /** Written to git's stdin, then closed. */
  input?: string;
}

export type GitFailure = 'time_limit' | 'git_error' | 'size_limit';

export interface GitStop {
  failure: GitFailure;
  detail: string;
  /** git's exit code, when it exited on its own. */
  exitCode?: number;
}

export type GitOutcome = { ok: true } | ({ ok: false } & GitStop);

export function scannerGitEnv(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const name of DROPPED_ENV) delete out[name];
  out.GIT_TERMINAL_PROMPT = '0';
  // A partial clone would otherwise fetch missing blobs over the network.
  out.GIT_NO_LAZY_FETCH = '1';
  out.GIT_OPTIONAL_LOCKS = '0';
  return out;
}

export function scannerGitArgs(args: readonly string[]): string[] {
  return [
    '--no-pager',
    ...FIXED_CONFIG.flatMap((setting) => ['-c', setting]),
    ...args,
  ];
}

/**
 * Runs git and hands each line of its stdout, without the newline, to
 * `onLine` as it arrives. `onLine` may return a failure to stop the run with
 * it. A line longer than `maxLineBytes` stops the run with `size_limit`, and
 * the deadline stops it with `time_limit`.
 */
export function streamGitLines(
  args: readonly string[],
  options: GitRunOptions & { maxLineBytes: number },
  onLine: (line: string) => GitFailure | undefined,
): Promise<GitOutcome> {
  return new Promise((resolve) => {
    let stop: GitStop | null = null;
    let settled = false;
    const child = spawn('git', scannerGitArgs(args), {
      cwd: options.cwd,
      env: scannerGitEnv(options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const halt = (failure: GitFailure, detail: string) => {
      if (stop) return;
      stop = { failure, detail };
      child.kill('SIGKILL');
    };
    const halted = (): GitStop | null => stop;
    const timer = setTimeout(
      () => halt('time_limit', 'deadline reached'),
      Math.max(0, options.deadline - Date.now()),
    );

    const decoder = new StringDecoder('utf8');
    let pending = '';
    const takeText = (text: string) => {
      if (halted()) return;
      pending += text;
      let start = 0;
      for (;;) {
        const newline = pending.indexOf('\n', start);
        if (newline < 0) break;
        const failure = onLine(pending.slice(start, newline));
        start = newline + 1;
        if (failure) return halt(failure, 'stopped by the reader');
        if (Date.now() > options.deadline)
          return halt('time_limit', 'deadline reached');
      }
      pending = pending.slice(start);
      if (Buffer.byteLength(pending) > options.maxLineBytes)
        halt('size_limit', 'one line is longer than the limit');
    };
    child.stdout.on('data', (chunk: Buffer) => takeText(decoder.write(chunk)));
    let stderrBytes = 0;
    child.stderr.on('data', (chunk: Buffer) => {
      // Drained so git never blocks on a full pipe; never kept or shown.
      stderrBytes += chunk.length;
    });
    child.stdin.on('error', () => {
      // git may exit before it reads all of stdin; its exit code says why.
    });
    child.stdin.end(options.input ?? '');

    const finish = (outcome: GitOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    child.on('error', (error) =>
      finish({ ok: false, failure: 'git_error', detail: error.message }),
    );
    child.on('close', (code) => {
      if (!halted()) {
        takeText(decoder.end());
        if (!halted() && pending !== '') {
          const failure = onLine(pending);
          pending = '';
          if (failure) halt(failure, 'stopped by the reader');
        }
      }
      const stopped = halted();
      if (stopped) return finish({ ok: false, ...stopped });
      if (code !== 0) {
        return finish({
          ok: false,
          failure: 'git_error',
          detail: `git exited ${String(code)} with ${stderrBytes} bytes on stderr`,
          exitCode: code ?? undefined,
        });
      }
      finish({ ok: true });
    });
  });
}

/** Runs git and returns its whole stdout, for the small listing commands. */
export async function runGit(
  args: readonly string[],
  options: GitRunOptions,
): Promise<{ ok: true; stdout: string } | ({ ok: false } & GitStop)> {
  const lines: string[] = [];
  const outcome = await streamGitLines(
    args,
    { ...options, maxLineBytes: 1024 * 1024 },
    (line) => {
      lines.push(line);
      return undefined;
    },
  );
  if (!outcome.ok) return outcome;
  return { ok: true, stdout: lines.join('\n') };
}
