// SPDX-License-Identifier: Apache-2.0

/**
 * The heartbeat body both Verifiers send Management every 30 seconds: the
 * Node server (`server.ts`) and the Cloudflare Verifier's VerifierState
 * object (closed source).
 */

/**
 * The sealed-archive format revision this Verifier seals
 * (internal design notes, "Gating Enable on the Verifier"): 2
 * is v4 with typed recipients (X25519 key files and AWS KMS RSA keys), the
 * per-row sealed checks and the other #2096 treatments. Management refuses
 * to turn sealing on while any Verifier that heartbeated in the last 10
 * minutes reports less, or nothing. A later revision never lowers it.
 */
export const SEALED_ARCHIVE_REVISION = 2;

export function heartbeatBody(
  echo: { profile?: string; transport?: string } = {},
): string {
  return JSON.stringify({
    currentConnections: 0,
    loadScore: 0,
    cpuUsage: 0,
    memoryUsage: 0,
    timestamp: Date.now(),
    signature: 'heartbeat',
    // Echoed on every heartbeat so the dashboard picks up post-deploy
    // profile flips without waiting for a re-registration.
    profile: echo.profile,
    transport: echo.transport,
    sealedArchive: SEALED_ARCHIVE_REVISION,
  });
}
