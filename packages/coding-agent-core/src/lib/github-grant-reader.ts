// SPDX-License-Identifier: Apache-2.0

/**
 * Framework-neutral read-only resolver for the V5 per-agent GitHub/GitLab
 * grant generation (`<configDir>/github-grants/current`).
 *
 * Shared by `@spellguard/coding-agent-core` (`commit-report-repository.ts`)
 * so both Claude Code (plus its hook hosts) and Codex resolve active grant
 * coverage using the exact same fail-closed file-permission and manifest rules
 * without depending on framework-specific config-store writers.
 */

import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readlinkSync,
} from 'node:fs';
import { platform } from 'node:os';
import { dirname, join } from 'node:path';
import {
  type ParsedGitRemote,
  gitRoutingKey,
  isGrantHost,
  isPathPrefix,
  isPathSegment,
  parseGitRemote,
} from './git-remote-canonicalizer';

export type ActiveGithubGrantResolution =
  | { state: 'absent' | 'unavailable' | 'unattributed' }
  | {
      state: 'available' | 'expired';
      scopedTokenId: string;
      /** Absent only on a legacy V4 credential that carries no expiry. */
      expiresAt?: string;
    };

interface NormalizedGrant {
  grantId: string;
  agentId: string;
  owner: string;
  host: string;
  pathPrefix: string;
  mode: string;
  repositories: string[];
  scopedTokenId: string;
  expiresAt: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURRENT_TARGET_PATTERN =
  /^generations\/(\d+)-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readPrivateConfigFile(path: string): string {
  const flags =
    fsConstants.O_RDONLY |
    (platform() === 'win32' ? 0 : fsConstants.O_NOFOLLOW);
  const fd = openSync(path, flags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error('protected config path is not a file');
    if (platform() !== 'win32' && (stat.mode & 0o077) !== 0) {
      throw new Error('protected config file permissions are too broad');
    }
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function protectedArtifactSize(path: string): number | null {
  const flags =
    fsConstants.O_RDONLY |
    (process.platform === 'win32' ? 0 : fsConstants.O_NOFOLLOW);
  try {
    const fd = openSync(path, flags);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) return null;
      if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
        return null;
      return stat.size;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

function tokenArtifactIsUsable(path: string): boolean {
  const size = protectedArtifactSize(path);
  return size !== null && size > 1;
}

type FrozenGeneration =
  | { state: 'absent' | 'unavailable' }
  | {
      state: 'selected';
      path: string;
      revision: string;
      deliveryId: string;
    };

function freezeGeneration(
  root: string,
  afterReadlink?: () => void,
): FrozenGeneration {
  const current = join(root, 'current');
  try {
    if (!lstatSync(current).isSymbolicLink()) return { state: 'unavailable' };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { state: 'absent' }
      : { state: 'unavailable' };
  }
  try {
    const target = readlinkSync(current);
    const match = CURRENT_TARGET_PATTERN.exec(target);
    if (!match) return { state: 'unavailable' };
    const generations = join(root, 'generations');
    const generation = join(root, target);
    const generationsStat = lstatSync(generations);
    const generationStat = lstatSync(generation);
    if (
      generationsStat.isSymbolicLink() ||
      !generationsStat.isDirectory() ||
      generationStat.isSymbolicLink() ||
      !generationStat.isDirectory()
    ) {
      return { state: 'unavailable' };
    }
    afterReadlink?.();
    return {
      state: 'selected',
      path: generation,
      revision: match[1],
      deliveryId: match[2],
    };
  } catch {
    return { state: 'unavailable' };
  }
}

function selectFrozenGeneration(
  configDir: string,
  afterReadlink?: () => void,
): FrozenGeneration {
  const framework = freezeGeneration(
    join(configDir, 'github-grants'),
    afterReadlink,
  );
  if (framework.state !== 'absent') return framework;
  return freezeGeneration(
    join(dirname(configDir), 'github-grants'),
    afterReadlink,
  );
}

function parseGenerationHeader(
  state: unknown,
  manifest: string,
  frozen: Extract<FrozenGeneration, { state: 'selected' }>,
): { grants: unknown[]; lines: string[] } | null {
  if (!isRecord(state) || state.protocolVersion !== 5) return null;
  if (state.deliveryId !== frozen.deliveryId) return null;
  if (state.grantSetRevision !== frozen.revision) return null;
  if (!Array.isArray(state.grants) || !manifest.endsWith('\n')) return null;
  const body = manifest.slice(0, -1);
  const lines = body === '' ? [] : body.split('\n');
  if (lines.length !== state.grants.length) return null;
  return { grants: state.grants, lines };
}

function managedGrant(raw: Record<string, unknown>): NormalizedGrant {
  return {
    grantId: raw.grantId as string,
    agentId: raw.agentId as string,
    owner: raw.owner as string,
    host:
      raw.host === undefined || raw.host === ''
        ? 'github.com'
        : (raw.host as string),
    pathPrefix: raw.pathPrefix === undefined ? '' : (raw.pathPrefix as string),
    mode: raw.mode as string,
    repositories: raw.repositoryNames as string[],
    scopedTokenId: raw.scopedTokenId as string,
    expiresAt: raw.expiresAt as string,
  };
}

function frameworkGrant(raw: Record<string, unknown>): NormalizedGrant | null {
  if (
    (raw.provider !== 'github' && raw.provider !== 'gitlab') ||
    raw.status !== 'valid'
  ) {
    return null;
  }
  const scope = isRecord(raw.scope) ? raw.scope : {};
  if (raw.provider === 'gitlab') {
    if (typeof raw.host !== 'string' || typeof raw.path_prefix !== 'string') {
      return null;
    }
    const host = raw.host.toLowerCase();
    const pathPrefix = raw.path_prefix.toLowerCase();
    return {
      grantId: raw.grant_id as string,
      agentId: raw.agent_id as string,
      owner: gitRoutingKey(host, pathPrefix),
      host,
      pathPrefix,
      mode: scope.mode as string,
      repositories: scope.repository_names as string[],
      scopedTokenId: raw.scoped_token_id as string,
      expiresAt: raw.expires_at as string,
    };
  }
  return {
    grantId: raw.grant_id as string,
    agentId: raw.agent_id as string,
    owner: raw.github_org_login as string,
    host: 'github.com',
    pathPrefix: '',
    mode: scope.mode as string,
    repositories: scope.repository_names as string[],
    scopedTokenId: raw.scoped_token_id as string,
    expiresAt: raw.expires_at as string,
  };
}

function validGrantScope(grant: NormalizedGrant, github: boolean): boolean {
  if (grant.mode === 'all') {
    if (
      grant.repositories !== undefined &&
      (!Array.isArray(grant.repositories) || grant.repositories.length > 0)
    ) {
      return false;
    }
    grant.repositories = [];
    return true;
  }
  if (
    grant.mode !== 'selected' ||
    !Array.isArray(grant.repositories) ||
    grant.repositories.length === 0
  ) {
    return false;
  }
  const repositories = new Set<string>();
  for (const repo of grant.repositories) {
    if (typeof repo !== 'string' || repo !== repo.toLowerCase()) return false;
    if (github) {
      const [owner, name, ...extra] = repo.split('/');
      if (owner !== grant.owner || !name || extra.length > 0) return false;
    } else {
      if (!repo.startsWith(`${grant.pathPrefix}/`)) return false;
      const rest = repo.slice(grant.pathPrefix.length + 1);
      if (!rest.split('/').every(isPathSegment)) return false;
    }
    if (repositories.has(repo)) return false;
    repositories.add(repo);
  }
  return repositories.size === grant.repositories.length;
}

function validNormalizedGrant(
  grant: NormalizedGrant,
  allowExpired = false,
): boolean {
  if (!UUID_PATTERN.test(grant.grantId) || !UUID_PATTERN.test(grant.agentId)) {
    return false;
  }
  if (
    typeof grant.owner !== 'string' ||
    !grant.owner ||
    grant.owner.trim() !== grant.owner
  ) {
    return false;
  }
  if (
    typeof grant.host !== 'string' ||
    typeof grant.pathPrefix !== 'string' ||
    !isGrantHost(grant.host) ||
    grant.host === 'gist.github.com'
  ) {
    return false;
  }
  if (
    !grant.scopedTokenId.trim() ||
    !Number.isFinite(Date.parse(grant.expiresAt))
  ) {
    return false;
  }
  const github = grant.host === 'github.com';
  if (github) {
    grant.owner = grant.owner.toLowerCase();
    if (!isPathSegment(grant.owner)) return false;
    if (grant.pathPrefix === '') grant.pathPrefix = grant.owner;
    if (grant.pathPrefix !== grant.owner) return false;
  } else {
    if (grant.pathPrefix === '') grant.pathPrefix = grant.owner;
    if (!isPathPrefix(grant.pathPrefix)) return false;
    if (grant.owner !== gitRoutingKey(grant.host, grant.pathPrefix)) {
      return false;
    }
  }
  if (!allowExpired && Date.parse(grant.expiresAt) <= Date.now()) return false;
  return validGrantScope(grant, github);
}

function normalizeGrant(
  raw: unknown,
  revision: string,
  allowExpired = false,
): NormalizedGrant | null {
  if (!isRecord(raw)) return null;
  const managed = typeof raw.grantId === 'string';
  if (!managed && raw.grant_set_revision !== revision) return null;
  const grant = managed ? managedGrant(raw) : frameworkGrant(raw);
  if (!grant || !validNormalizedGrant(grant, allowExpired)) return null;
  return grant;
}

function matchManifestGrant(
  generationPath: string,
  fields: string[],
  grant: NormalizedGrant,
  seen: Set<string>,
): NormalizedGrant | null {
  let host: string;
  let pathPrefix: string;
  if (fields.length === 5) {
    host = 'github.com';
    pathPrefix = fields[0];
  } else if (fields.length === 7) {
    host = fields[5];
    pathPrefix = fields[6];
    if (fields[0] !== gitRoutingKey(host, pathPrefix)) return null;
  } else {
    return null;
  }
  if (host !== grant.host || pathPrefix !== grant.pathPrefix) return null;
  const [owner, grantId, tokenRelative, mode, repositories] = fields;
  if (seen.has(grantId) || grantId !== grant.grantId) return null;
  if (owner !== grant.owner || mode !== grant.mode) return null;
  if (repositories !== grant.repositories.join(',')) return null;
  if (tokenRelative !== `tokens/${grantId}`) return null;
  if (!tokenArtifactIsUsable(join(generationPath, tokenRelative))) return null;
  seen.add(grantId);
  return grant;
}

function resolveFromGeneration(
  frozen: Extract<FrozenGeneration, { state: 'selected' }>,
  state: unknown,
  manifest: string,
  remote: ParsedGitRemote,
  agentId: string,
): ActiveGithubGrantResolution {
  const header = parseGenerationHeader(state, manifest, frozen);
  if (!header) return { state: 'unavailable' };
  const seen = new Set<string>();
  const seenOwners = new Set<string>();
  const pathSegments = remote.path.split('/').length;
  let selected: NormalizedGrant | undefined;
  let selectedDepth = 0;
  for (let index = 0; index < header.lines.length; index++) {
    const fields = header.lines[index].split('\t');
    const grant = normalizeGrant(header.grants[index], frozen.revision, true);
    if (!grant || grant.agentId !== agentId || seenOwners.has(grant.owner)) {
      return { state: 'unavailable' };
    }
    const matched = matchManifestGrant(frozen.path, fields, grant, seen);
    if (!matched) return { state: 'unavailable' };
    seenOwners.add(grant.owner);
    const depth = matched.pathPrefix.split('/').length;
    const covers =
      matched.host === remote.host &&
      remote.path.startsWith(`${matched.pathPrefix}/`) &&
      (matched.host !== 'github.com' || pathSegments === 2) &&
      (matched.mode === 'all' || matched.repositories.includes(remote.path));
    if (covers && depth > selectedDepth) {
      selected = matched;
      selectedDepth = depth;
    }
  }
  if (!selected) return { state: 'unavailable' };
  return {
    state:
      Date.parse(selected.expiresAt) <= Date.now() ? 'expired' : 'available',
    scopedTokenId: selected.scopedTokenId,
    expiresAt: selected.expiresAt,
  };
}

function manifestGrantHosts(manifest: string): Set<string> {
  const hosts = new Set<string>();
  for (const line of manifest.split('\n')) {
    if (line === '') continue;
    const fields = line.split('\t');
    if (fields.length === 5) {
      hosts.add('github.com');
    } else if (
      fields.length === 7 &&
      fields[0] === gitRoutingKey(fields[5], fields[6]) &&
      isGrantHost(fields[5]) &&
      fields[5] !== 'gist.github.com'
    ) {
      hosts.add(fields[5]);
    }
  }
  return hosts;
}

export function resolveActiveGithubGrantCredential(
  configDir: string,
  remoteUrl: string | undefined,
  agentId: string,
  options: { afterCurrentReadlink?: () => void } = {},
): ActiveGithubGrantResolution {
  const selected = selectFrozenGeneration(
    configDir,
    options.afterCurrentReadlink,
  );
  if (selected.state !== 'selected') return selected;
  const remote = remoteUrl ? parseGitRemote(remoteUrl) : null;
  if (!remote) return { state: 'unattributed' };
  let manifest: string | null = null;
  try {
    manifest = readPrivateConfigFile(join(selected.path, 'manifest.tsv'));
  } catch {
    manifest = null;
  }
  if (
    remote.host !== 'github.com' &&
    (manifest === null || !manifestGrantHosts(manifest).has(remote.host))
  ) {
    return { state: 'unattributed' };
  }
  if (manifest === null) return { state: 'unavailable' };
  try {
    const state = JSON.parse(
      readPrivateConfigFile(join(selected.path, 'state.json')),
    );
    return resolveFromGeneration(selected, state, manifest, remote, agentId);
  } catch {
    return { state: 'unavailable' };
  }
}
