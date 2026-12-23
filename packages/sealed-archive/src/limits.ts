// SPDX-License-Identifier: Apache-2.0

/**
 * Limits that more than one side must agree on
 * (internal design notes, "Rules for every key").
 *
 * This module imports nothing, so a bundle can take it without the rest of
 * the package.
 */

/**
 * The most archive keys an organization may ever register, active and
 * revoked together. A revoked key is never removed (records sealed to it
 * stay readable with it) and is always part of the trusted set the vault
 * frame is given, so the frame's protocol accepts exactly this many, and
 * Management refuses a key past it. At most 16 of them are active (the
 * format's recipient bound).
 */
export const SEALED_ARCHIVE_MAX_KEYS = 256;
