// SPDX-License-Identifier: Apache-2.0

/**
 * The report key (#2279, internal design notes, "The key"): an
 * Ed25519 key pair the plugin makes on the agent's machine, beside the
 * plugin's `config.json`, and registers with Management by its public half.
 * The private key never leaves the file: it is never sent, logged or put in
 * a statement.
 *
 *   <configDir>/report-key.json   0600  the pair, the agent and the plugin
 *   <configDir>/report-key.pub    0644  the public key and the fingerprint
 *   <configDir>/report-key.state  0600  the last registration answer
 *
 * The key file is written to a unique temporary file and hard-linked to its
 * name, which fails when the name exists, so a hook and the daemon that make a
 * key at once both end with the same one.
 */

import {
  type KeyObject,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { platform } from 'node:os';
import { join } from 'node:path';
import {
  type AgentReportPlugin,
  agentReportSigningBytes,
  reportKeyProofBytes,
} from './signed-report';

export const REPORT_KEY_FILE = 'report-key.json';
export const REPORT_KEY_PUBLIC_FILE = 'report-key.pub';
export const REPORT_KEY_STATE_FILE = 'report-key.state';

/** Every file the report key keeps. Reset deletes all of them. */
export const REPORT_KEY_FILES: readonly string[] = [
  REPORT_KEY_FILE,
  REPORT_KEY_PUBLIC_FILE,
  REPORT_KEY_STATE_FILE,
];

const KEY_FILE_FORMAT = 1;

/** A loaded report key. `privateKey` stays in this process. */
export interface ReportKey {
  agentId: string;
  plugin: AgentReportPlugin;
  /** The raw 32-byte Ed25519 public key, base64url. */
  publicKey: string;
  /** SHA-256 of the raw public key, 64 lowercase hex. */
  fingerprint: string;
  createdAt: string;
  privateKey: KeyObject;
}

interface KeyFile {
  format: number;
  algorithm: 'ed25519';
  agent_id: string;
  plugin: AgentReportPlugin;
  private_key_pkcs8: string;
  public_key: string;
  fingerprint: string;
  created_at: string;
}

/** The key's fingerprint: SHA-256 of the raw public key, lowercase hex. */
export function reportKeyFingerprint(publicKeyB64url: string): string {
  return createHash('sha256')
    .update(Buffer.from(publicKeyB64url, 'base64url'))
    .digest('hex');
}

function rawPublicKey(privateKey: KeyObject): string {
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  if (typeof jwk.x !== 'string') throw new Error('not an Ed25519 key');
  return jwk.x;
}

/**
 * Read a file only when it is a regular file, not a symbolic link, and no one
 * but its owner can read or write it.
 */
export function readOwnerOnlyFile(path: string): string {
  const noFollow = platform() === 'win32' ? 0 : fsConstants.O_NOFOLLOW;
  const fd = openSync(path, fsConstants.O_RDONLY | noFollow);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
    if (platform() !== 'win32' && (stat.mode & 0o077) !== 0) {
      throw new Error(`${path} is readable by others`);
    }
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

/**
 * Atomically write an owner-only (0600) file via a random exclusive temp file
 * (`O_CREAT | O_EXCL`), fsyncing before rename and unlinking the temp file on
 * any error.
 */
export function writeOwnerOnlyFileAtomic(
  dir: string,
  filename: string,
  content: string,
): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = writeTempFile(dir, content, 0o600);
  try {
    renameSync(tmp, join(dir, filename));
  } catch (err) {
    removeQuietly(tmp);
    throw err;
  }
}

function writeTempFile(dir: string, content: string, mode: number): string {
  const tmp = join(dir, `.report-key.${randomBytes(8).toString('hex')}.tmp`);
  const fd = openSync(tmp, 'wx', mode);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return tmp;
}

function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Already gone.
  }
}

function parseKeyFile(text: string): ReportKey {
  const file = JSON.parse(text) as Partial<KeyFile>;
  if (
    file.format !== KEY_FILE_FORMAT ||
    file.algorithm !== 'ed25519' ||
    typeof file.agent_id !== 'string' ||
    (file.plugin !== 'claude_code' && file.plugin !== 'codex') ||
    typeof file.private_key_pkcs8 !== 'string' ||
    typeof file.created_at !== 'string'
  ) {
    throw new Error('report key file is not format 1');
  }
  const privateKey = createPrivateKey({
    key: Buffer.from(file.private_key_pkcs8, 'base64url'),
    format: 'der',
    type: 'pkcs8',
  });
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('report key is not Ed25519');
  }
  const publicKey = rawPublicKey(privateKey);
  return {
    agentId: file.agent_id,
    plugin: file.plugin,
    publicKey,
    // Derived from the key itself, never trusted from the file.
    fingerprint: reportKeyFingerprint(publicKey),
    createdAt: file.created_at,
    privateKey,
  };
}

/** Read the key file, or null when there is none. Throws on a bad file. */
export function readReportKey(configDir: string): ReportKey | null {
  let text: string;
  try {
    text = readOwnerOnlyFile(join(configDir, REPORT_KEY_FILE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  return parseKeyFile(text);
}

function writePublicFile(configDir: string, key: ReportKey): void {
  const content = `${JSON.stringify(
    {
      format: KEY_FILE_FORMAT,
      algorithm: 'ed25519',
      agent_id: key.agentId,
      plugin: key.plugin,
      public_key: key.publicKey,
      fingerprint: key.fingerprint,
      created_at: key.createdAt,
    },
    null,
    2,
  )}\n`;
  const tmp = writeTempFile(configDir, content, 0o644);
  renameSync(tmp, join(configDir, REPORT_KEY_PUBLIC_FILE));
}

/**
 * Delete the key, its public file, its registration state, and any leftover
 * `.report-key.*.tmp` files from an interrupted atomic write.
 */
export function deleteReportKey(configDir: string): void {
  for (const name of REPORT_KEY_FILES) removeQuietly(join(configDir, name));
  try {
    for (const name of readdirSync(configDir)) {
      if (name.startsWith('.report-key.') && name.endsWith('.tmp')) {
        removeQuietly(join(configDir, name));
      }
    }
  } catch {
    // Directory absent or unreadable.
  }
}

/**
 * The agent's report key in `configDir`, made now when there is none. A key
 * file that belongs to another agent or plugin, or that can't be read, is an
 * earlier identity's: it is deleted and a new key is made.
 */
export function loadOrCreateReportKey(input: {
  configDir: string;
  agentId: string;
  plugin: AgentReportPlugin;
  now?: () => Date;
}): ReportKey {
  const agentId = input.agentId.toLowerCase();
  mkdirSync(input.configDir, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 3; attempt++) {
    let existing: ReportKey | null = null;
    try {
      existing = readReportKey(input.configDir);
    } catch {
      deleteReportKey(input.configDir);
    }
    if (existing) {
      if (
        existing.agentId.toLowerCase() === agentId &&
        existing.plugin === input.plugin
      ) {
        return existing;
      }
      deleteReportKey(input.configDir);
    }

    const { privateKey } = generateKeyPairSync('ed25519');
    const publicKey = rawPublicKey(privateKey);
    const createdAt = (input.now?.() ?? new Date()).toISOString();
    const file: KeyFile = {
      format: KEY_FILE_FORMAT,
      algorithm: 'ed25519',
      agent_id: agentId,
      plugin: input.plugin,
      private_key_pkcs8: privateKey
        .export({ format: 'der', type: 'pkcs8' })
        .toString('base64url'),
      public_key: publicKey,
      fingerprint: reportKeyFingerprint(publicKey),
      created_at: createdAt,
    };
    const tmp = writeTempFile(
      input.configDir,
      `${JSON.stringify(file, null, 2)}\n`,
      0o600,
    );
    try {
      linkSync(tmp, join(input.configDir, REPORT_KEY_FILE));
    } catch (error) {
      // Another process made the key first: use that one.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      continue;
    } finally {
      removeQuietly(tmp);
    }
    const key: ReportKey = {
      agentId,
      plugin: input.plugin,
      publicKey,
      fingerprint: file.fingerprint,
      createdAt,
      privateKey,
    };
    writePublicFile(input.configDir, key);
    return key;
  }
  throw new Error('report key could not be made');
}

/** Sign a report text. Returns the signature as base64url. */
export function signAgentReport(key: ReportKey, text: string): string {
  return sign(null, agentReportSigningBytes(text), key.privateKey).toString(
    'base64url',
  );
}

/** The proof of possession a registration carries. */
export function reportKeyProof(key: ReportKey): string {
  return sign(
    null,
    reportKeyProofBytes(key.publicKey),
    key.privateKey,
  ).toString('base64url');
}

/** What Management last said about the key. */
export type ReportKeyState = 'active' | 'pending' | 'retired';

export interface ReportKeyRegistration {
  fingerprint: string;
  state: ReportKeyState;
  /** The Management origin that answered. */
  baseUrl: string;
  at: string;
}

/** The last registration answer for this key, or null. */
export function readReportKeyState(
  configDir: string,
): ReportKeyRegistration | null {
  try {
    const parsed = JSON.parse(
      readOwnerOnlyFile(join(configDir, REPORT_KEY_STATE_FILE)),
    ) as Partial<ReportKeyRegistration>;
    if (
      typeof parsed.fingerprint !== 'string' ||
      (parsed.state !== 'active' &&
        parsed.state !== 'pending' &&
        parsed.state !== 'retired') ||
      typeof parsed.baseUrl !== 'string' ||
      typeof parsed.at !== 'string'
    ) {
      return null;
    }
    return parsed as ReportKeyRegistration;
  } catch {
    return null;
  }
}

export function writeReportKeyState(
  configDir: string,
  registration: ReportKeyRegistration,
): void {
  const tmp = writeTempFile(
    configDir,
    `${JSON.stringify(registration)}\n`,
    0o600,
  );
  renameSync(tmp, join(configDir, REPORT_KEY_STATE_FILE));
}
