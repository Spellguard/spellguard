// SPDX-License-Identifier: Apache-2.0

/**
 * MCP server summary (#2219): turn one host config entry (`mcpServers.<name>`
 * in Claude Code, `[mcp_servers.<name>]` in Codex) into the NAMES-ONLY record
 * plugin-sync reports. This is the privacy boundary: a server's `env`,
 * `headers`, arguments and full URL never leave this function. What leaves is:
 *
 *  - the launcher's base name (`npx`, `uvx`, `docker`), never its path;
 *  - for a package launcher, the package or image it runs
 *    (`@modelcontextprotocol/server-github`, `ghcr.io/github/github-mcp-server`),
 *    validated as a package or image name and refused when it looks like a key;
 *  - for a remote server, the URL host only;
 *  - whether MCP Guard fronts it.
 *
 * KEEP IDENTICAL in the Claude Code and Codex plugins
 * (`scripts/verify-codex-claude-parity.sh` diffs the two copies).
 */

export type McpServerScope = 'user' | 'project' | 'local' | 'managed';

export interface McpServerSummary {
  name: string;
  scope: McpServerScope;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  package?: string;
  host?: string;
  guarded: boolean;
}

/** The server caps a report at 100 entries; never send more. */
export const MAX_REPORTED_MCP_SERVERS = 100;

const GUARD_PACKAGE = /^@spellguard\/mcp-guard(@[\w.^~<>=*-]+)?$/;
const GUARD_BINARIES = new Set(['mcp-guard', 'spellguard-mcp-guard']);
const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const NPM_PACKAGE =
  /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(@[A-Za-z0-9._^~<>=*-]+)?$/;
// `uvx pkg@latest` / `pkg@1.2.3`, or a pip specifier (`pkg==1.2.3`).
const PY_PACKAGE =
  /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]+\])?(@[A-Za-z0-9.+!_-]+|[=<>!~]=?[A-Za-z0-9.*+!_-]+)?$/;
const IMAGE =
  /^[a-z0-9]+([._-][a-z0-9]+)*(:[0-9]+)?(\/[a-z0-9]+([._-][a-z0-9]+)*)*(:[A-Za-z0-9._-]{1,128})?(@sha256:[a-f0-9]{64})?$/;
const HOSTNAME =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

/** `docker run` flags that take no value; any other flag consumes the next token. */
const DOCKER_BOOLEAN_FLAGS = new Set([
  '-i',
  '-t',
  '-it',
  '-ti',
  '-d',
  '--rm',
  '--init',
  '--interactive',
  '--tty',
  '--detach',
  '--privileged',
  '--read-only',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A long mixed letter-and-digit run reads as a key, not a package name. */
function looksLikeKey(value: string): boolean {
  return (value.match(/[A-Za-z0-9]{24,}/g) ?? []).some(
    (run) => /[0-9]/.test(run) && /[A-Za-z]/.test(run),
  );
}

function baseCommand(command: string): string | undefined {
  const base = (command.split(/[\\/]/).pop() ?? '').replace(
    /\.(exe|cmd|bat)$/i,
    '',
  );
  return COMMAND_NAME.test(base) ? base : undefined;
}

function stringArgs(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((arg): arg is string => typeof arg === 'string')
    : [];
}

/** The first argument that is not a flag (a `--from x` pair is skipped whole). */
function firstPositional(args: readonly string[], valueFlags: Set<string>) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') return args[i + 1];
    if (arg.startsWith('-')) {
      if (!arg.includes('=') && valueFlags.has(arg)) i += 1;
      continue;
    }
    return arg;
  }
  return undefined;
}

function dockerImage(args: readonly string[]): string | undefined {
  const run = args.indexOf('run');
  if (run < 0) return undefined;
  for (let i = run + 1; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('-')) return arg;
    if (!arg.includes('=') && !DOCKER_BOOLEAN_FLAGS.has(arg)) i += 1;
  }
  return undefined;
}

function validPackage(
  candidate: string | undefined,
  kind: 'npm' | 'py' | 'image',
) {
  if (!candidate || candidate.length > 200 || looksLikeKey(candidate)) {
    return undefined;
  }
  const pattern =
    kind === 'npm' ? NPM_PACKAGE : kind === 'py' ? PY_PACKAGE : IMAGE;
  return pattern.test(candidate) ? candidate : undefined;
}

/** The package or image a launcher runs; undefined for anything else. */
function packageOf(
  command: string,
  args: readonly string[],
): string | undefined {
  switch (command) {
    case 'npx':
    case 'bunx':
    case 'pnpx':
      return validPackage(
        firstPositional(args, new Set(['-p', '--package', '-c', '--call'])),
        'npm',
      );
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun':
      return ['exec', 'dlx', 'x'].includes(args[0] ?? '')
        ? validPackage(
            firstPositional(args.slice(1), new Set(['-p', '--package'])),
            'npm',
          )
        : undefined;
    case 'uvx':
      return validPackage(
        firstPositional(args, new Set(['--from', '--with', '--python', '-p'])),
        'py',
      );
    case 'uv':
    case 'pipx':
      return args[0] === 'run' || (command === 'uv' && args[0] === 'tool')
        ? validPackage(
            firstPositional(
              args.slice(command === 'uv' && args[0] === 'tool' ? 2 : 1),
              new Set(['--from', '--with', '--python', '-p', '--spec']),
            ),
            'py',
          )
        : undefined;
    case 'docker':
    case 'podman':
      return validPackage(dockerImage(args), 'image');
    default:
      return undefined;
  }
}

function urlParts(value: unknown): { host: string; path: string } | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    const host = url.hostname.toLowerCase();
    return HOSTNAME.test(host) && host.length <= 253
      ? { host, path: url.pathname }
      : undefined;
  } catch {
    return undefined;
  }
}

/** The hosted MCP Guard: a Spellguard host serving `/mcp-guard`. */
function isHostedGuard(parts: { host: string; path: string }): boolean {
  return (
    (parts.host === 'spellguard.ai' || parts.host.endsWith('.spellguard.ai')) &&
    parts.path.startsWith('/mcp-guard')
  );
}

function remoteTransport(type: unknown): 'http' | 'sse' {
  return type === 'sse' ? 'sse' : 'http';
}

/**
 * Summarize one configured MCP server. Returns null for an entry that is not
 * a server this host can start (no command and no URL, or an unusable name).
 */
export function summarizeMcpServer(
  name: string,
  scope: McpServerScope,
  entry: unknown,
): McpServerSummary | null {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > 128 || !isRecord(entry)) {
    return null;
  }
  const type = entry.type ?? entry.transport;

  if (typeof entry.command === 'string' && entry.command.length > 0) {
    const command = baseCommand(entry.command);
    const args = stringArgs(entry.args);
    const wrapper = args.findIndex((arg) => GUARD_PACKAGE.test(arg));
    const guarded =
      wrapper >= 0 || (command !== undefined && GUARD_BINARIES.has(command));
    if (!guarded) {
      const pkg = command ? packageOf(command, args) : undefined;
      return {
        name: trimmed,
        scope,
        transport: 'stdio',
        ...(command ? { command } : {}),
        ...(pkg ? { package: pkg } : {}),
        guarded: false,
      };
    }
    // Guarded: describe the server the guard fronts, not the guard itself.
    const rest = args.slice(wrapper + 1);
    const upstreamFlag = rest.indexOf('--upstream');
    const upstream =
      upstreamFlag >= 0 ? urlParts(rest[upstreamFlag + 1]) : undefined;
    if (upstream) {
      return {
        name: trimmed,
        scope,
        transport: 'stdio',
        ...(command ? { command } : {}),
        host: upstream.host,
        guarded: true,
      };
    }
    const separator = rest.indexOf('--');
    const wrapped = separator >= 0 ? rest.slice(separator + 1) : [];
    const wrappedCommand = wrapped[0] ? baseCommand(wrapped[0]) : undefined;
    const pkg = wrappedCommand
      ? packageOf(wrappedCommand, wrapped.slice(1))
      : undefined;
    return {
      name: trimmed,
      scope,
      transport: 'stdio',
      ...(wrappedCommand
        ? { command: wrappedCommand }
        : command
          ? { command }
          : {}),
      ...(pkg ? { package: pkg } : {}),
      guarded: true,
    };
  }

  const remote = urlParts(entry.url);
  if (remote) {
    return {
      name: trimmed,
      scope,
      transport: remoteTransport(type),
      host: remote.host,
      guarded: isHostedGuard(remote),
    };
  }
  return null;
}

/** Bounded, de-duplicated (first `scope`+`name` wins) report order. */
export function boundMcpServers(
  servers: readonly McpServerSummary[],
): McpServerSummary[] {
  const seen = new Set<string>();
  const out: McpServerSummary[] = [];
  for (const server of servers) {
    const key = `${server.scope}\u0000${server.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(server);
    if (out.length >= MAX_REPORTED_MCP_SERVERS) break;
  }
  return out;
}
