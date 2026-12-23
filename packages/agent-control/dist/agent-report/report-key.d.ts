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
import { type KeyObject } from 'node:crypto';
import { type AgentReportPlugin } from './signed-report';
export declare const REPORT_KEY_FILE = "report-key.json";
export declare const REPORT_KEY_PUBLIC_FILE = "report-key.pub";
export declare const REPORT_KEY_STATE_FILE = "report-key.state";
/** Every file the report key keeps. Reset deletes all of them. */
export declare const REPORT_KEY_FILES: readonly string[];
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
/** The key's fingerprint: SHA-256 of the raw public key, lowercase hex. */
export declare function reportKeyFingerprint(publicKeyB64url: string): string;
/**
 * Read a file only when it is a regular file, not a symbolic link, and no one
 * but its owner can read or write it.
 */
export declare function readOwnerOnlyFile(path: string): string;
/**
 * Atomically write an owner-only (0600) file via a random exclusive temp file
 * (`O_CREAT | O_EXCL`), fsyncing before rename and unlinking the temp file on
 * any error.
 */
export declare function writeOwnerOnlyFileAtomic(dir: string, filename: string, content: string): void;
/** Read the key file, or null when there is none. Throws on a bad file. */
export declare function readReportKey(configDir: string): ReportKey | null;
/**
 * Delete the key, its public file, its registration state, and any leftover
 * `.report-key.*.tmp` files from an interrupted atomic write.
 */
export declare function deleteReportKey(configDir: string): void;
/**
 * The agent's report key in `configDir`, made now when there is none. A key
 * file that belongs to another agent or plugin, or that can't be read, is an
 * earlier identity's: it is deleted and a new key is made.
 */
export declare function loadOrCreateReportKey(input: {
    configDir: string;
    agentId: string;
    plugin: AgentReportPlugin;
    now?: () => Date;
}): ReportKey;
/** Sign a report text. Returns the signature as base64url. */
export declare function signAgentReport(key: ReportKey, text: string): string;
/** The proof of possession a registration carries. */
export declare function reportKeyProof(key: ReportKey): string;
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
export declare function readReportKeyState(configDir: string): ReportKeyRegistration | null;
export declare function writeReportKeyState(configDir: string, registration: ReportKeyRegistration): void;
