// SPDX-License-Identifier: Apache-2.0
//
// Writes the shared test vectors into scenarios/. Deterministic: running it
// twice produces the same bytes. After running it, format the JSON with the
// repository's formatter (see README.md); string contents are unaffected.
//
//   node packages/audit-verify/testdata/generate.mjs
//
// Each scenario starts from one valid stream and changes one thing, so the
// expected outcome is written down by hand next to the change.

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
} from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// The Evidence Layer's reference libraries make the capsules and CLL
// checkpoints, so the vectors are what a conforming producer writes.
import {
  createEd25519Identity,
  sealCapsule,
  signCapsuleId,
} from '@action-state-group/agent-action-capsule/core';
import {
  CheckpointRunner,
  MemoryStore,
  createCheckpointIdentity,
} from '@action-state-group/cll';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'scenarios');
// Sealed archives for the replay scenarios, sealed by sealed-v4/generate.ts
// for this stream's organization.
const SEALED = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'sealed-v4', 'vectors.json'),
    'utf8',
  ),
).replay;
// Where a replay scenario stores a row's sealed policy-checks object.
const CHECKS_KEY = (id) => `spellguard/checks/${id}.json`;
const BUCKET = 'spellguard-audit-checkpoints-test';
const REGION = 'us-west-2';
const HOST = `${BUCKET}.s3.${REGION}.amazonaws.com`;
const HOUR = 3_600_000;
const T0 = Date.parse('2026-11-10T00:17:00.000Z');

const uuid = (n) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const GENERATION = uuid(0xa0);
const ORG = uuid(0xb0);
const OTHER_GENERATION = uuid(0xc0);
const OTHER_ORG = uuid(0xb1);
const PREFIX = `audit-checkpoints/${GENERATION}/${ORG}/`;

const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const iso = (ms) => new Date(ms).toISOString();
const seqName = (seq) => String(seq).padStart(12, '0');
const keyOf = (seq, prefix = PREFIX) => `${prefix}${seqName(seq)}.json`;
const recordId = (i) => uuid(0x1000 + i);

// ── Records ──────────────────────────────────────────────────────────────────

/** jsonb's text form, which Postgres uses for nested values. */
function jsonbText(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(jsonbText).join(', ')}]`;
  if (typeof value === 'object') {
    return `{${Object.entries(value)
      .map(([k, v]) => `${JSON.stringify(k)}: ${jsonbText(v)}`)
      .join(', ')}}`;
  }
  return JSON.stringify(value);
}

/** A record in the shape Postgres' json_build_object(...)::text produces. */
function recordText(i, overrides = {}) {
  const at = `${iso(T0 - HOUR + i * 60_000).slice(0, -1)}000Z`;
  const fields = {
    format: 1,
    id: recordId(i),
    organization_id: ORG,
    agent_id: uuid(0x2000 + (i % 3)),
    direction: i % 2 ? 'outbound' : 'inbound',
    message_hash: sha(`message ${i}`),
    sender_id: 'agent-a',
    recipient_id: 'agent-b',
    timestamp: at,
    attestation_level: 'self',
    correlation_id: null,
    policy_checks: [{ policy: 'pii-detection', result: 'pass' }],
    response_level: 'allow',
    severity: 'info',
    verifier_id: 'verifier-test',
    verifier_signature: `sig_${sha(`message ${i}`).slice(0, 16)}`,
    commitment_tx_id: null,
    event_type: 'message',
    archive_ref: null,
    needs_review: false,
    metadata: {},
    created_at: at,
    ...overrides,
  };
  return `{${Object.entries(fields)
    .map(([k, v]) => `${JSON.stringify(k)} : ${jsonbText(v)}`)
    .join(', ')}}`;
}

// ── Verifier keys and signed records ─────────────────────────────────────────

const KEYS_PREFIX = 'audit-checkpoints/keys/';
const shaBytes = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A deterministic Ed25519 key from a label (the seed is its SHA-256). */
function testKey(label) {
  const seed = createHash('sha256').update(label, 'utf8').digest();
  const der = Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'),
    seed,
  ]);
  const privateKey = createPrivateKey({
    key: der,
    format: 'der',
    type: 'pkcs8',
  });
  const publicRaw = Buffer.from(
    createPublicKey(privateKey).export({ format: 'jwk' }).x,
    'base64url',
  );
  const keyId = shaBytes(publicRaw).slice(0, 16);
  return {
    privateKey,
    publicKey: publicRaw.toString('hex'),
    keyId,
    objectKey: `${KEYS_PREFIX}${keyId}.json`,
    body: `${JSON.stringify({
      format: 1,
      kind: 'verifier-audit-key',
      algorithm: 'ed25519',
      key_id: keyId,
      public_key: publicRaw.toString('hex'),
    })}\n`,
  };
}

const KEY = testKey('spellguard audit-verify test key 1');
const OTHER_KEY = testKey('spellguard audit-verify test key 2');
/** The key is published two hours before the first checkpoint. */
const KEY_UPLOADED = T0 - 2 * HOUR;
/** Records 7 to 14 are signed by the Verifier; the rest predate signing. */
const SIGNED = new Set([7, 8, 9, 10, 11, 12, 13, 14]);

const recordAt = (i) => T0 - HOUR + i * 60_000;
const POLICY_CHECKS = [
  {
    policyId: 'pii-detection',
    policyName: 'PII detection',
    decision: 'permit',
    responseLevel: 'allow',
    severity: 'info',
    detections: [],
  },
];

/** The values a Verifier signs for record i, in the signed record's order. */
function signedValues(i, key = KEY) {
  return {
    format: 1,
    key_id: key.keyId,
    id: recordId(i),
    agent_id: uuid(0x2000 + (i % 3)),
    direction: i % 2 ? 'outbound' : 'inbound',
    sender_id: 'agent-a',
    recipient_id: 'agent-b',
    timestamp: iso(recordAt(i)),
    message_hash: sha(`message ${i}`),
    attestation_level: 'self',
    correlation_id: null,
    event_type: 'message',
    response_level: 'allow',
    policy_checks: POLICY_CHECKS.map((c) => ({
      policy_id: c.policyId,
      decision: c.decision,
      response_level: c.responseLevel,
      severity: c.severity,
    })),
    archive_ref: `message-${i}`,
    archive_sha256: sha(`archive ${i}`),
    verifier_id: 'verifier-test',
    signed_at: iso(recordAt(i) + 400),
  };
}

/** Signs a signed record's exact text: `ed25519:<key id>:<128 hex>`. */
function signText(text, key = KEY) {
  const signature = cryptoSign(null, Buffer.from(text, 'utf8'), key.privateKey);
  return `ed25519:${key.keyId}:${signature.toString('hex')}`;
}

/**
 * Record i as the Verifier signed it: the signed record, its signature, and
 * the record overrides that make the row hold the signed values.
 */
function signedRecord(i, { changes = {}, key = KEY } = {}) {
  const text = JSON.stringify({ ...signedValues(i, key), ...changes });
  return {
    text,
    signature: signText(text, key),
    // Records 7 to 10 hold their checks as a JSON string, as Spellguard stores
    // most of them; 11 to 14 as an array.
    row: {
      policy_checks: i <= 10 ? JSON.stringify(POLICY_CHECKS) : POLICY_CHECKS,
      archive_ref: `message-${i}`,
    },
  };
}

// ── Agent Action Capsules ─────────────────────────────────────────────────────

const AUDIT_RECORD_MEMBER = 'ai.spellguard.audit_record';

function disposition(responseLevel) {
  if (responseLevel === 'block' || responseLevel === 'quarantine') {
    return {
      approver: 'policy',
      decision: 'reject',
      human_disposed: false,
      verdict_class: 'blocked',
    };
  }
  if (responseLevel === 'rate_limit') {
    return {
      approver: 'policy',
      decision: 'reject',
      human_disposed: false,
      verdict_class: 'denied',
    };
  }
  return { approver: 'policy', decision: 'accept', human_disposed: false };
}

const constraints = (checks) =>
  checks.map((c) => ({
    id: 'ai.spellguard.policy_check',
    result: c.decision === 'deny' ? 'fail' : 'pass',
    severity: c.severity ?? 'unspecified',
    blocking:
      c.decision === 'deny' &&
      ['block', 'quarantine', 'rate_limit'].includes(c.response_level ?? ''),
  }));

/**
 * Record i as the Verifier states it in a capsule, sealed by the reference
 * library, with a Producer Envelope signed by `key`. `changes` alter the
 * stated values, `members` the capsule's own members (both before sealing);
 * `envelopeOver` signs another capsule id.
 */
async function makeCapsule(
  i,
  { changes = {}, members = {}, key = KEY, envelopeOver = null } = {},
) {
  const {
    format: _format,
    key_id: _keyId,
    signed_at: _signedAt,
    ...values
  } = { ...signedValues(i), ...changes };
  const body = {
    spec_version: 'draft-mih-scitt-agent-action-capsule-05',
    format_version: '4',
    canonicalization_id: 'jcs',
    action_id: values.id,
    action_type: 'decide',
    operator: ORG,
    developer: values.agent_id,
    timestamp: values.timestamp,
    disposition: disposition(values.response_level),
    assurance: {
      attestation_mode: 'self_attested',
      effect_mode: 'not_applicable',
      ledger_mode: 'standalone',
    },
    constraints: constraints(values.policy_checks),
    [AUDIT_RECORD_MEMBER]: { format: 1, ...values },
    ...members,
  };
  const sealed = await sealCapsule(body);
  const envelope = signCapsuleId(
    envelopeOver ?? sealed.capsule_id,
    createEd25519Identity(key.privateKey),
  );
  return {
    text: JSON.stringify(sealed),
    id: sealed.capsule_id,
    envelope: Buffer.from(envelope).toString('hex'),
  };
}

/** Capsules for every signed record, as a Verifier with capsules on sends. */
const CAPSULES = {};
for (const i of SIGNED) CAPSULES[i] = await makeCapsule(i);

// ── CLL checkpoints ──────────────────────────────────────────────────────────

const CLL_PREFIX = `audit-checkpoints/cll/${GENERATION}/${ORG}/`;
const CLL_LOG_PREFIX = `spellguard.audit/${GENERATION}/${ORG}/`;
const cllKeyOf = (seq) => `${CLL_PREFIX}${seqName(seq)}.cbor`;
/** Segments hold at most this many leaves in the vectors (25,000 in production). */
const SEGMENT_LEAVES = 8;

/** A deterministic CLL checkpoint key from a label, and its key object. */
function cllKey(label, kind = 'cll-checkpoint-key') {
  const seed = createHash('sha256').update(label, 'utf8').digest();
  const identity = createCheckpointIdentity(new Uint8Array(seed));
  const publicKey = Buffer.from(identity.publicKey).toString('hex');
  const keyId = shaBytes(identity.publicKey).slice(0, 16);
  return {
    identity,
    publicKey,
    keyId,
    objectKey: `${KEYS_PREFIX}${keyId}.json`,
    body: `${JSON.stringify({
      format: 1,
      kind,
      algorithm: 'ed25519',
      key_id: keyId,
      public_key: publicKey,
    })}\n`,
  };
}

const CLL_KEY = cllKey('spellguard audit-verify test CLL key 1');
const OTHER_CLL_KEY = cllKey('spellguard audit-verify test CLL key 2');
const CLL_KEY_UPLOADED = T0 - HOUR;

/**
 * The CLL checkpoints of a stream, as the writer makes them: records objects
 * fill segments of at most SEGMENT_LEAVES leaves, each a log of its own named
 * for its first records seq, and the reference runner signs a checkpoint
 * after each seq in `checkpointAt` and at the end of each segment.
 * `leafOverride(seq, leaves)` may change the leaves appended for an object,
 * `skip` leaves objects out of every log, and `newSegmentAt` starts a segment
 * at an object whatever its size.
 */
async function buildCll(
  objects,
  {
    key = CLL_KEY,
    leafOverride,
    checkpointAt = null,
    skip = new Set(),
    newSegmentAt = new Set(),
  } = {},
) {
  const records = objects.filter(
    (o) => o.kind === 'records' && !skip.has(o.seq),
  );
  const out = [];
  let segment = null;
  let now = new Date(T0);
  for (const [index, o] of records.entries()) {
    let leaves = JSON.parse(o.body).leaves.map((leaf) => leaf.sha256);
    if (leafOverride) leaves = leafOverride(o.seq, leaves);
    if (
      !segment ||
      newSegmentAt.has(o.seq) ||
      segment.leaves + leaves.length > SEGMENT_LEAVES
    ) {
      const store = new MemoryStore();
      segment = {
        leaves: 0,
        store,
        runner: new CheckpointRunner(store, {
          logId: `${CLL_LOG_PREFIX}${seqName(o.seq)}`,
          identity: key.identity,
          entryCadence: 1,
          clock: () => now,
        }),
      };
    }
    for (const leaf of leaves) {
      await segment.store.append({
        value: new Uint8Array(Buffer.from(leaf, 'hex')),
        appendedAt: new Date(T0),
      });
    }
    segment.leaves += leaves.length;
    const next = records[index + 1];
    const nextLeaves = next ? JSON.parse(next.body).leaves.length : 0;
    const segmentEnds =
      !next ||
      newSegmentAt.has(next.seq) ||
      segment.leaves + nextLeaves > SEGMENT_LEAVES;
    if (!segmentEnds && checkpointAt && !checkpointAt.has(o.seq)) continue;
    now = new Date(uploadedAt(o.seq) + 1_000);
    const signed = await segment.runner.runOnce();
    if (!signed) throw new Error(`no CLL checkpoint for ${o.seq}`);
    const lastModified = uploadedAt(o.seq) + 2_000;
    out.push({
      seq: o.seq,
      key: cllKeyOf(o.seq),
      versionId: `c${o.seq}-a`,
      lastModified: iso(lastModified),
      retainUntil: iso(lastModified + 25 * HOUR),
      bodyHex: Buffer.from(signed.cose).toString('hex'),
    });
  }
  return out;
}

// ── Checkpoints ──────────────────────────────────────────────────────────────

function checkpointBody(seq, previousSha256, content) {
  const head = {
    format: 1,
    generation: GENERATION,
    stream: ORG,
    seq,
    previous_sha256: previousSha256,
    written_at: iso(T0 + (seq - 1) * HOUR),
    kind: content.kind,
  };
  let body;
  if (content.kind === 'records') {
    body = { ...head, leaves: content.leaves };
  } else if (content.kind === 'disposal') {
    body = {
      ...head,
      reason: content.reason,
      retention_days: content.retention_days,
      leaves: content.leaves,
    };
  } else {
    body = { ...head, leaves: [] };
  }
  return `${JSON.stringify(body)}\n`;
}

const uploadedAt = (seq) => T0 + (seq - 1) * HOUR + 4_000;

/**
 * A stream from a plan. `texts[i]` is record i as it was checkpointed.
 * `tamper(seq, body)` may rewrite an object's parsed body before it is hashed.
 */
function buildStream(plan, texts, tamper = () => {}) {
  const firstSeqOf = new Map();
  const objects = [];
  let previous = null;
  plan.forEach((content, index) => {
    const seq = index + 1;
    let resolved;
    if (content.kind === 'records') {
      resolved = {
        kind: 'records',
        leaves: content.records.map((i) => {
          if (!firstSeqOf.has(i)) firstSeqOf.set(i, seq);
          return { id: recordId(i), sha256: sha(texts[i]) };
        }),
      };
    } else if (content.kind === 'disposal') {
      resolved = {
        kind: 'disposal',
        reason: content.reason,
        retention_days: content.retention_days,
        leaves: content.records.map((i) => ({
          id: recordId(i),
          sha256: content.shaOverride?.[i] ?? sha(texts[i]),
          checkpoint_seq: firstSeqOf.get(i),
        })),
      };
    } else {
      resolved = { kind: 'heartbeat' };
    }
    let body = checkpointBody(seq, previous, resolved);
    const parsed = JSON.parse(body);
    if (tamper(seq, parsed) === true) body = `${JSON.stringify(parsed)}\n`;
    const lastModified = uploadedAt(seq);
    const object = {
      seq,
      kind: resolved.kind,
      body,
      sha256: sha(body),
      leafCount: resolved.kind === 'heartbeat' ? 0 : resolved.leaves.length,
      writtenAt: parsed.written_at,
      key: keyOf(seq),
      versionId: `v${seq}-a`,
      lastModified: iso(lastModified),
      retainUntil: iso(lastModified + 25 * HOUR),
    };
    objects.push(object);
    previous = object.sha256;
  });
  return { objects, firstSeqOf };
}

// ── URLs ─────────────────────────────────────────────────────────────────────

function signature(seed) {
  const amzDate = '20261110T221700Z';
  return [
    'X-Amz-Algorithm=AWS4-HMAC-SHA256',
    `X-Amz-Credential=${encodeURIComponent('AKIAEXAMPLEKEY/20261110/us-west-2/s3/aws4_request')}`,
    `X-Amz-Date=${amzDate}`,
    'X-Amz-Expires=604800',
    'X-Amz-SignedHeaders=host',
    `X-Amz-Signature=${sha(`signature ${seed}`)}`,
  ].join('&');
}

function listingUrl(
  page,
  { prefix = PREFIX, maxKeys = 1000, host = HOST } = {},
) {
  const marker =
    page === 0 ? '' : `&key-marker=${encodeURIComponent(keyOf(page * 500))}`;
  return `https://${host}/?versions=&prefix=${encodeURIComponent(prefix)}&max-keys=${maxKeys}${marker}&${signature(`list ${page}`)}`;
}

function objectUrl(key, host = HOST) {
  const path = key.split('/').map(encodeURIComponent).join('/');
  return `https://${host}/${path}?${signature(`get ${key}`)}`;
}

function cllListingUrl(page) {
  const marker =
    page === 0 ? '' : `&key-marker=${encodeURIComponent(cllKeyOf(page * 500))}`;
  return `https://${HOST}/?versions=&prefix=${encodeURIComponent(CLL_PREFIX)}&max-keys=1000${marker}&${signature(`list cll ${page}`)}`;
}

function keysListingUrl({ prefix = KEYS_PREFIX, host = HOST } = {}) {
  return `https://${host}/?versions=&prefix=${encodeURIComponent(prefix)}&max-keys=1000&${signature('list keys')}`;
}

// ── Scenarios ────────────────────────────────────────────────────────────────

const PASS_COUNTS = { ok: 10, pending: 2, deleted: 2, missing: 0, tampered: 0 };

/**
 * The valid stream every scenario starts from:
 *   seq 1  records   r1–r6   (r5 was checkpointed as "block")
 *   seq 2  records   r7–r10
 *   seq 3  disposal  r2, r3  (retention, 30 days)
 *   seq 4  heartbeat
 *   seq 5  records   r11, r12
 * plus r13 and r14, not checkpointed yet. r2 and r3 are gone from the export.
 */
function baseScenario(name) {
  const texts = {};
  const signed = {};
  for (let i = 1; i <= 15; i++) {
    if (SIGNED.has(i)) {
      signed[i] = signedRecord(i);
      texts[i] = recordText(i, {
        ...signed[i].row,
        verifier_signature: signed[i].signature,
      });
    } else {
      texts[i] = recordText(i, i === 5 ? { response_level: 'block' } : {});
    }
  }
  return {
    name,
    texts,
    signed,
    keys: {
      absent: false,
      inManifest: [KEY],
      versionOverrides: {},
      extraVersions: [],
      deleteMarkers: [],
      extraObjects: [],
      urlOverrides: {},
      uploadedAt: KEY_UPLOADED,
    },
    plan: [
      { kind: 'records', records: [1, 2, 3, 4, 5, 6] },
      { kind: 'records', records: [7, 8, 9, 10] },
      {
        kind: 'disposal',
        reason: 'retention',
        retention_days: 30,
        records: [2, 3],
      },
      { kind: 'heartbeat' },
      { kind: 'records', records: [11, 12] },
    ],
    tamper: () => false,
    present: [1, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    pending: [13, 14],
    lineOverrides: {},
    extraLines: [],
    s3: {
      omit: new Set(),
      extraVersions: [],
      deleteMarkers: [],
      versionOverrides: {},
    },
    manifest: {
      omit: new Set(),
      sha256Overrides: {},
      urlOverrides: {},
      listingOverrides: {},
    },
    state: null,
    // Capsules by record number; none unless a scenario adds them.
    capsules: {},
    // CLL checkpoints; null unless a scenario turns them on (see evidence()).
    cll: null,
    // Management's audit key; null unless a scenario has human approvals.
    managementKey: null,
    allowedBuckets: [BUCKET],
    now: null,
    nowOffsetHours: 1,
    expected: { ok: true, counts: { ...PASS_COUNTS }, codes: [] },
  };
}

async function render(sc) {
  const { objects, firstSeqOf } = buildStream(sc.plan, sc.texts, sc.tamper);
  const lastSeq = objects.length;

  const versions = [];
  for (const o of objects) {
    if (sc.s3.omit.has(o.seq)) continue;
    versions.push({
      key: o.key,
      version_id: o.versionId,
      last_modified: o.lastModified,
      lock_mode: 'COMPLIANCE',
      retain_until: o.retainUntil,
      body: o.body,
      ...(sc.s3.versionOverrides[o.seq] ?? {}),
    });
  }
  versions.push(...sc.s3.extraVersions.map((make) => make(objects)));
  const deleteMarkers = sc.s3.deleteMarkers.map((make) => make(objects));

  // Archived message objects (and sealed checks objects, `checks:<log
  // id>`), for replay scenarios.
  for (const [ref, body] of Object.entries(sc.archives?.objects ?? {})) {
    versions.push({
      key: ref.startsWith('checks:')
        ? CHECKS_KEY(ref.slice('checks:'.length))
        : `spellguard/archive/${ref}.json`,
      version_id: `a-${ref}`,
      last_modified: iso(T0),
      lock_mode: null,
      retain_until: null,
      body,
    });
  }

  // The published Verifier key, unless the scenario removes it.
  if (!sc.keys.absent) {
    versions.push({
      key: KEY.objectKey,
      version_id: 'k1-a',
      last_modified: iso(sc.keys.uploadedAt),
      lock_mode: 'COMPLIANCE',
      retain_until: iso(sc.keys.uploadedAt + 400 * 24 * HOUR),
      body: KEY.body,
      ...sc.keys.versionOverrides,
    });
    versions.push(...sc.keys.extraVersions);
    versions.push(...sc.keys.extraObjects);
    deleteMarkers.push(...sc.keys.deleteMarkers);
  }

  // CLL checkpoints, their key, and their part of the manifest.
  let cllManifest = null;
  if (sc.cll) {
    const c = sc.cll;
    const built = await buildCll(objects, {
      key: c.signWith,
      leafOverride: c.leafOverride,
      checkpointAt: c.checkpointAt,
      skip: c.skip,
      newSegmentAt: c.newSegmentAt,
    });
    const kept = built.filter((o) => !c.omit.has(o.seq));
    for (const o of kept) {
      if (c.omitS3.has(o.seq)) continue;
      versions.push({
        key: o.key,
        version_id: o.versionId,
        last_modified: o.lastModified,
        lock_mode: 'COMPLIANCE',
        retain_until: o.retainUntil,
        body_hex: o.bodyHex,
        ...(c.versionOverrides[o.seq] ?? {}),
      });
    }
    versions.push(...c.extraVersions.map((make) => make(built)));
    deleteMarkers.push(...c.deleteMarkers.map((make) => make(built)));
    versions.push({
      key: c.key.objectKey,
      version_id: 'ck1-a',
      last_modified: iso(CLL_KEY_UPLOADED),
      lock_mode: 'COMPLIANCE',
      retain_until: iso(CLL_KEY_UPLOADED + 400 * 24 * HOUR),
      body: c.keyBody ?? c.key.body,
    });
    const inManifest = kept.filter((o) => !c.omitManifest.has(o.seq));
    const highest = inManifest.reduce((m, o) => Math.max(m, o.seq), 0);
    const pages = Math.max(1, Math.ceil(highest / 500));
    const listing = [];
    for (let page = 0; page < pages; page++) {
      listing.push(cllListingUrl(page));
    }
    cllManifest = {
      log_id: c.logId ?? CLL_LOG_PREFIX,
      prefix: CLL_PREFIX,
      listing,
      checkpoints: inManifest.map((o) => ({
        seq: o.seq,
        url: objectUrl(o.key),
      })),
      checkpoint_key: { key_id: c.key.keyId, url: objectUrl(c.key.objectKey) },
    };
  }

  // Management's audit key, when a scenario has human approval capsules.
  if (sc.managementKey) {
    const k = sc.managementKey;
    versions.push({
      key: k.key.objectKey,
      version_id: 'mk1-a',
      last_modified: iso(k.uploadedAt),
      lock_mode: 'COMPLIANCE',
      retain_until: iso(k.uploadedAt + 400 * 24 * HOUR),
      body: k.key.body,
    });
  }

  const inManifest = objects.filter(
    (o) =>
      !sc.manifest.omit.has(o.seq) &&
      !(sc.manifest.beyond ?? new Set()).has(o.seq),
  );
  const maxManifestSeq = inManifest.reduce((m, o) => Math.max(m, o.seq), 0);
  const pages = Math.max(1, Math.ceil(maxManifestSeq / 500));
  const listing = [];
  for (let page = 0; page < pages; page++) {
    listing.push(sc.manifest.listingOverrides[page] ?? listingUrl(page));
  }
  const lastUpload = objects.length
    ? Date.parse(objects[objects.length - 1].lastModified)
    : T0;
  const now = sc.now ?? iso(lastUpload + sc.nowOffsetHours * HOUR);
  const exportedAt = iso(Date.parse(now) - 5 * 60_000);
  const manifest = {
    format: 1,
    exported_at: exportedAt,
    bucket: BUCKET,
    region: REGION,
    generation: GENERATION,
    stream: ORG,
    prefix: PREFIX,
    urls_expire_at: iso(Date.parse(exportedAt) + 7 * 24 * HOUR),
    listing,
    checkpoints: inManifest.map((o) => ({
      seq: o.seq,
      kind: o.kind,
      written_at: o.writtenAt,
      leaf_count: o.leafCount,
      sha256: sc.manifest.sha256Overrides[o.seq] ?? o.sha256,
      url: sc.manifest.urlOverrides[o.seq] ?? objectUrl(o.key),
    })),
    records: sc.manifest.records ?? {
      from_seq: 1,
      to_seq: sc.manifest.unbounded ? null : maxManifestSeq,
      pending: true,
    },
    ...(sc.manifest.selection ? { selection: sc.manifest.selection } : {}),
    ...(sc.archives
      ? {
          archives: sc.archives.links.map((ref) => ({
            archive_ref: ref,
            url: objectUrl(`spellguard/archive/${ref}.json`),
          })),
        }
      : {}),
    ...(sc.checks
      ? {
          checks: sc.checks.links.map((id) => ({
            log_id: id,
            url: objectUrl(CHECKS_KEY(id)),
          })),
        }
      : {}),
    ...(sc.keys.absent
      ? {}
      : {
          keys: {
            listing: sc.keys.listingOverride ?? keysListingUrl(),
            objects: sc.keys.inManifest.map((key) => ({
              key_id: key.keyId,
              url: sc.keys.urlOverrides[key.keyId] ?? objectUrl(key.objectKey),
            })),
          },
        }),
    ...(cllManifest ? { cll: cllManifest } : {}),
    ...(sc.managementKey?.inManifest
      ? {
          management_key: {
            key_id: sc.managementKey.key.keyId,
            url: objectUrl(sc.managementKey.key.objectKey),
          },
        }
      : {}),
  };

  const line = (i, checkpointSeq) => {
    const out = {
      id: recordId(i),
      checkpoint_seq: checkpointSeq,
      record: sc.texts[i],
      ...(sc.signed[i] ? { signed_record: sc.signed[i].text } : {}),
      ...(sc.capsules[i]
        ? {
            capsule: sc.capsules[i].text,
            capsule_envelope: sc.capsules[i].envelope,
          }
        : {}),
      ...(sc.lineOverrides[i] ?? {}),
    };
    for (const [k, v] of Object.entries(out))
      if (v === undefined) delete out[k];
    return out;
  };
  const lines = [];
  for (const i of sc.present) lines.push(line(i, firstSeqOf.get(i) ?? null));
  for (const i of sc.pending) lines.push(line(i, null));
  lines.push(...sc.extraLines);

  const dir = join(OUT, sc.name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, 'records.jsonl'),
    lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
  );
  writeFileSync(
    join(dir, 's3.json'),
    `${JSON.stringify({ bucket: BUCKET, versions, delete_markers: deleteMarkers }, null, 2)}\n`,
  );
  if (sc.state) {
    writeFileSync(
      join(dir, 'state.json'),
      `${JSON.stringify(sc.state(objects, now), null, 2)}\n`,
    );
  }
  // Unless a scenario says otherwise, every exported line signed with a
  // ed25519 signature verifies, and every other line is unsigned.
  const signatures = sc.expected.signatures ?? {
    valid: lines.filter((l) =>
      JSON.parse(l.record).verifier_signature?.startsWith?.('ed25519:'),
    ).length,
    unsigned: lines.filter(
      (l) => !JSON.parse(l.record).verifier_signature?.startsWith?.('ed25519:'),
    ).length,
    unverified: 0,
    invalid: 0,
  };
  // Unless a scenario says otherwise, every exported capsule is valid.
  const capsules = sc.expected.capsules ?? {
    valid: lines.filter((l) => l.capsule !== undefined).length,
    none: lines.filter((l) => l.capsule === undefined).length,
    unverified: 0,
    invalid: 0,
  };
  const expected = {
    now,
    allowed_buckets: sc.allowedBuckets,
    ok: sc.expected.ok,
    counts: sc.expected.counts,
    signatures,
    capsules,
    cll: sc.expected.cll ?? null,
    codes: [...new Set(sc.expected.codes)].sort(),
    ...(sc.expected.diffs ? { diffs: sc.expected.diffs } : {}),
    ...(sc.expected.signedDiffs
      ? { signed_diffs: sc.expected.signedDiffs }
      : {}),
    ...(sc.expected.capsuleDiffs
      ? { capsule_diffs: sc.expected.capsuleDiffs }
      : {}),
    ...(sc.expected.replay ? { replay: sc.expected.replay } : {}),
  };
  writeFileSync(
    join(dir, 'expected.json'),
    `${JSON.stringify(expected, null, 2)}\n`,
  );
  return lastSeq;
}

const savedStream = (generation, checkpoints, verifiedAt) => ({
  bucket: BUCKET,
  generation,
  stream: ORG,
  checkpoints,
  verified_at: verifiedAt,
});

const scenarios = [];
const add = (name, change) => {
  const sc = baseScenario(name);
  change?.(sc);
  scenarios.push(sc);
};
const fail = (sc, codes, counts = {}) => {
  sc.expected = {
    ok: false,
    counts: { ...PASS_COUNTS, ...counts },
    codes,
  };
};

add('pass');

// An export without a range: every records checkpoint is accounted for.
add('unbounded_range', (sc) => {
  sc.manifest.unbounded = true;
});

// With no upper bound, a record missing from the newest checkpoint is still
// reported.
add('unbounded_range_missing', (sc) => {
  sc.manifest.unbounded = true;
  sc.present = sc.present.filter((i) => i !== 12);
  fail(sc, ['record_missing'], { ok: 9, missing: 1 });
});

add('record_changed', (sc) => {
  sc.lineOverrides[5] = {
    record: recordText(5),
    checkpointed_record: sc.texts[5],
  };
  fail(sc, ['record_changed'], { ok: 9, tampered: 1 });
  sc.expected.diffs = {
    [recordId(5)]: [{ field: 'response_level', now: 'allow', was: 'block' }],
  };
});

add('record_missing', (sc) => {
  sc.present = sc.present.filter((i) => i !== 6);
  fail(sc, ['record_missing'], { ok: 9, missing: 1 });
});

add('record_deleted_unexplained', (sc) => {
  sc.plan.push({
    kind: 'disposal',
    reason: 'unattributed',
    retention_days: null,
    records: [6],
  });
  sc.present = sc.present.filter((i) => i !== 6);
  fail(sc, ['record_deleted_unexplained'], { ok: 9, deleted: 3 });
});

add('disposal_mismatch', (sc) => {
  sc.plan[2].shaOverride = { 3: sha('not the record') };
  fail(sc, ['disposal_mismatch'], { deleted: 1, tampered: 1 });
});

add('disposed_but_present', (sc) => {
  sc.present = [2, ...sc.present];
  fail(sc, ['disposed_but_present'], { deleted: 1, tampered: 1 });
});

add('record_unlisted', (sc) => {
  sc.extraLines.push({
    id: recordId(15),
    checkpoint_seq: 2,
    record: sc.texts[15],
  });
  fail(sc, ['record_unlisted'], { tampered: 1 });
});

add('record_invalid', (sc) => {
  sc.lineOverrides[4] = { record: recordText(4, { id: recordId(99) }) };
  fail(sc, ['record_invalid'], { ok: 9, tampered: 1 });
  // An invalid record has no signature or capsule state.
  sc.expected.signatures = { valid: 8, unsigned: 3, unverified: 0, invalid: 0 };
  sc.expected.capsules = { valid: 0, none: 11, unverified: 0, invalid: 0 };
});

add('extra_version', (sc) => {
  // Same bytes, written on top: the lock does not stop a new version, and a
  // plain GET now returns the new one.
  sc.s3.extraVersions.push((objects) => ({
    key: objects[1].key,
    version_id: 'v2-b',
    last_modified: iso(Date.parse(objects[1].lastModified) + 30 * 60_000),
    lock_mode: 'COMPLIANCE',
    retain_until: objects[1].retainUntil,
    body: objects[1].body,
  }));
  fail(sc, ['extra_version', 'version_mismatch']);
});

add('delete_marker', (sc) => {
  sc.s3.deleteMarkers.push((objects) => ({
    key: objects[3].key,
    version_id: 'dm4',
    last_modified: iso(Date.parse(objects[3].lastModified) + 10 * 60_000),
  }));
  fail(sc, ['checkpoint_unreadable', 'delete_marker']);
});

add('chain_broken', (sc) => {
  sc.tamper = (seq, body) => {
    if (seq !== 5) return false;
    body.previous_sha256 = '0'.repeat(64);
    return true;
  };
  fail(sc, ['chain_broken']);
});

add('not_locked', (sc) => {
  sc.s3.versionOverrides[2] = { lock_mode: null, retain_until: null };
  fail(sc, ['not_locked']);
});

add('version_mismatch', (sc) => {
  sc.s3.versionOverrides[2] = { get_version_id: 'v2-other' };
  fail(sc, ['version_mismatch']);
});

add('checkpoint_missing', (sc) => {
  sc.s3.omit.add(4);
  fail(sc, ['checkpoint_missing']);
});

add('checkpoint_not_exported', (sc) => {
  sc.manifest.omit.add(4);
  fail(sc, ['checkpoint_not_exported']);
});

add('checkpoint_unreadable', (sc) => {
  // Records whose checkpoint cannot be read are reported as unlisted.
  sc.s3.versionOverrides[2] = { get_status: 500 };
  fail(sc, ['checkpoint_unreadable', 'record_unlisted'], {
    ok: 6,
    tampered: 4,
  });
});

add('ledger_mismatch', (sc) => {
  sc.manifest.sha256Overrides[2] = sha('a forged ledger entry');
  fail(sc, ['ledger_mismatch']);
});

add('duplicate_leaf', (sc) => {
  sc.plan[4] = { kind: 'records', records: [11, 12, 7] };
  fail(sc, ['duplicate_leaf']);
});

const zero = { ok: 0, pending: 0, deleted: 0, missing: 0, tampered: 0 };
const zeroSignatures = { valid: 0, unsigned: 0, unverified: 0, invalid: 0 };
const zeroCapsules = { valid: 0, none: 0, unverified: 0, invalid: 0 };

add('url_mismatch', (sc) => {
  sc.manifest.urlOverrides[2] = objectUrl(keyOf(2), 'evil.example.com');
  sc.expected = {
    ok: false,
    counts: zero,
    signatures: zeroSignatures,
    capsules: zeroCapsules,
    codes: ['url_mismatch'],
  };
});

add('url_mismatch_prefix', (sc) => {
  sc.manifest.listingOverrides[0] = listingUrl(0, {
    prefix: `audit-checkpoints/${GENERATION}/${OTHER_ORG}/`,
  });
  sc.expected = {
    ok: false,
    counts: zero,
    signatures: zeroSignatures,
    capsules: zeroCapsules,
    codes: ['url_mismatch'],
  };
});

add('bucket_not_allowed', (sc) => {
  sc.allowedBuckets = ['spellguard-audit-checkpoints-prod'];
  sc.expected = {
    ok: false,
    counts: zero,
    signatures: zeroSignatures,
    capsules: zeroCapsules,
    codes: ['bucket_not_allowed'],
  };
});

add('listing_incomplete', (sc) => {
  // The only page stops after three versions, so seqs 4 and 5 are never seen.
  sc.manifest.listingOverrides[0] = listingUrl(0, { maxKeys: 3 });
  fail(sc, ['checkpoint_missing', 'listing_incomplete'], {
    ok: 8,
    pending: 4,
  });
});

add('multipage', (sc) => {
  sc.plan = [{ kind: 'records', records: [1, 2, 3] }];
  for (let i = 0; i < 1000; i++) sc.plan.push({ kind: 'heartbeat' });
  sc.present = [1, 2, 3];
  sc.pending = [];
  sc.expected = {
    ok: true,
    counts: { ...zero, ok: 3 },
    codes: [],
  };
});

add('checkpoints_beyond_export', (sc) => {
  sc.plan.push({ kind: 'heartbeat' });
  sc.manifest.beyond = new Set([6]);
  sc.expected = {
    ok: true,
    counts: { ...PASS_COUNTS },
    codes: ['checkpoints_beyond_export'],
  };
});

add('stream_stale', (sc) => {
  sc.nowOffsetHours = 30;
  sc.expected = {
    ok: true,
    counts: { ...PASS_COUNTS },
    codes: ['stream_stale'],
  };
});

add('saved_checkpoint_changed', (sc) => {
  sc.state = (objects, now) => ({
    format: 1,
    streams: {
      [`${BUCKET}/${GENERATION}/${ORG}`]: savedStream(
        GENERATION,
        { 1: objects[0].sha256, 2: sha('what checkpoint 2 used to be') },
        iso(Date.parse(now) - 24 * HOUR),
      ),
    },
  });
  fail(sc, ['saved_checkpoint_changed']);
});

add('saved_checkpoint_gone', (sc) => {
  sc.state = (objects, now) => ({
    format: 1,
    streams: {
      [`${BUCKET}/${GENERATION}/${ORG}`]: savedStream(
        GENERATION,
        { 1: objects[0].sha256, 7: sha('checkpoint 7') },
        iso(Date.parse(now) - 24 * HOUR),
      ),
    },
  });
  fail(sc, ['saved_checkpoint_gone']);
});

add('stream_generation_changed', (sc) => {
  sc.state = (_objects, now) => ({
    format: 1,
    streams: {
      [`${BUCKET}/${OTHER_GENERATION}/${ORG}`]: savedStream(
        OTHER_GENERATION,
        { 1: sha('an earlier database') },
        iso(Date.parse(now) - 24 * HOUR),
      ),
    },
  });
  sc.expected = {
    ok: true,
    counts: { ...PASS_COUNTS },
    codes: ['stream_generation_changed'],
  };
});

// ── Signed records ───────────────────────────────────────────────────────────

const BASE_SIGNATURES = { valid: 8, unsigned: 4, unverified: 0, invalid: 0 };
const resign = (sc, i, rowChanges = {}) => {
  sc.texts[i] = recordText(i, {
    ...sc.signed[i].row,
    verifier_signature: sc.signed[i].signature,
    ...rowChanges,
  });
};

// Changed before its first checkpoint, so the checkpoint hashes the changed
// record and only the signature catches it: r8 was signed as "block".
add('signed_field_changed_before_checkpoint', (sc) => {
  sc.signed[8] = signedRecord(8, { changes: { response_level: 'block' } });
  resign(sc, 8);
  fail(sc, ['signed_field_mismatch'], { ok: 9, tampered: 1 });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
  sc.expected.signedDiffs = {
    [recordId(8)]: [{ field: 'response_level', now: 'allow', was: 'block' }],
  };
});

// A pending record changed after it was signed.
add('signed_field_changed_pending', (sc) => {
  resign(sc, 13, { response_level: 'block' });
  fail(sc, ['signed_field_mismatch'], { pending: 1, tampered: 1 });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
  sc.expected.signedDiffs = {
    [recordId(13)]: [{ field: 'response_level', now: 'block', was: 'allow' }],
  };
});

// A policy check's decision changed, with the top-level decision left alone.
add('signed_policy_check_changed', (sc) => {
  resign(sc, 12, {
    policy_checks: [{ ...POLICY_CHECKS[0], decision: 'deny' }],
  });
  fail(sc, ['signed_field_mismatch'], { ok: 9, tampered: 1 });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
});

// The same, in a record whose checks are stored as a JSON string.
add('signed_policy_check_changed_text', (sc) => {
  resign(sc, 9, {
    policy_checks: JSON.stringify([{ ...POLICY_CHECKS[0], decision: 'deny' }]),
  });
  fail(sc, ['signed_field_mismatch'], { ok: 9, tampered: 1 });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
});

// r9's signature is not the Verifier's: its last byte differs.
add('signature_invalid', (sc) => {
  const s = sc.signed[9].signature;
  resign(sc, 9, {
    verifier_signature: `${s.slice(0, -2)}${s.endsWith('00') ? '01' : '00'}`,
  });
  fail(sc, ['signature_invalid'], { ok: 9, tampered: 1 });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
});

// The row and its signed record were both changed to "block" before the
// checkpoint; the signature no longer covers the signed record.
add('signed_record_altered', (sc) => {
  sc.signed[10] = {
    ...sc.signed[10],
    text: JSON.stringify({ ...signedValues(10), response_level: 'block' }),
  };
  resign(sc, 10, { response_level: 'block' });
  fail(sc, ['signature_invalid'], { ok: 9, tampered: 1 });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
});

add('signed_record_missing', (sc) => {
  sc.lineOverrides[11] = { signed_record: undefined };
  fail(sc, ['signed_record_missing'], { ok: 9, tampered: 1 });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
});

// The export holds no key for the signatures, so none can be checked.
add('signature_key_unknown', (sc) => {
  sc.keys.inManifest = [];
  sc.expected = {
    ok: true,
    counts: { ...PASS_COUNTS },
    signatures: { ...BASE_SIGNATURES, valid: 0, unverified: 8 },
    codes: ['signature_key_unknown'],
  };
});

// An export from before records were signed has no keys at all.
add('keys_absent', (sc) => {
  sc.keys.absent = true;
  sc.expected = {
    ok: true,
    counts: { ...PASS_COUNTS },
    signatures: { ...BASE_SIGNATURES, valid: 0, unverified: 8 },
    codes: ['signature_key_unknown'],
  };
});

// The key was published after r7 to r9 were written: it cannot vouch for them.
add('signature_predates_key', (sc) => {
  sc.keys.uploadedAt = recordAt(10) - 30_000;
  sc.expected = {
    ok: true,
    counts: { ...PASS_COUNTS },
    signatures: { ...BASE_SIGNATURES, valid: 5, unverified: 3 },
    codes: ['signature_predates_key'],
  };
});

const untrustedKey = (sc) => {
  fail(sc, ['key_invalid', 'signature_key_unknown']);
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 0, unverified: 8 };
};

// Another public key written on top of the locked key object.
add('key_extra_version', (sc) => {
  sc.keys.extraVersions.push({
    key: KEY.objectKey,
    version_id: 'k1-b',
    last_modified: iso(KEY_UPLOADED + HOUR),
    lock_mode: 'COMPLIANCE',
    retain_until: iso(KEY_UPLOADED + 400 * 24 * HOUR),
    body: KEY.body,
  });
  untrustedKey(sc);
});

add('key_delete_marker', (sc) => {
  sc.keys.deleteMarkers.push({
    key: KEY.objectKey,
    version_id: 'k1-dm',
    last_modified: iso(KEY_UPLOADED + HOUR),
  });
  untrustedKey(sc);
});

add('key_not_locked', (sc) => {
  sc.keys.versionOverrides = { lock_mode: null, retain_until: null };
  untrustedKey(sc);
});

// The object is named for one key but holds another's public key.
add('key_mismatch', (sc) => {
  const forged = JSON.parse(KEY.body);
  forged.public_key = OTHER_KEY.publicKey;
  sc.keys.versionOverrides = { body: `${JSON.stringify(forged)}\n` };
  untrustedKey(sc);
});

add('key_url_mismatch', (sc) => {
  sc.keys.urlOverrides[KEY.keyId] = objectUrl(OTHER_KEY.objectKey);
  sc.expected = {
    ok: false,
    counts: zero,
    signatures: zeroSignatures,
    capsules: zeroCapsules,
    codes: ['url_mismatch'],
  };
});

add('key_unexpected_object', (sc) => {
  sc.keys.extraObjects.push({
    key: `${KEYS_PREFIX}notes.txt`,
    version_id: 'n1',
    last_modified: iso(KEY_UPLOADED),
    lock_mode: 'COMPLIANCE',
    retain_until: iso(KEY_UPLOADED + HOUR),
    body: 'notes\n',
  });
  fail(sc, ['unexpected_key']);
});

// ── Replaying a session ──────────────────────────────────────────────────────

// Session "session-1": signed r11 and r12 (checkpointed) and r13 (pending), and
// unsigned r6, whose archive was never signed. Each signed record's archive
// object holds the bytes whose hash the Verifier signed.
const replayScenario = (sc) => {
  for (const i of [11, 12, 13]) {
    sc.signed[i] = signedRecord(i, {
      changes: { correlation_id: 'session-1' },
    });
    resign(sc, i, { correlation_id: 'session-1' });
  }
  sc.texts[6] = recordText(6, {
    correlation_id: 'session-1',
    archive_ref: 'message-6',
  });
  sc.archives = {
    links: ['message-6', 'message-11', 'message-12', 'message-13'],
    objects: {
      'message-6': 'archive 6',
      'message-11': 'archive 11',
      'message-12': 'archive 12',
      'message-13': 'archive 13',
    },
  };
  sc.expected.replay = {
    session: 'session-1',
    ok: true,
    codes: [],
    archives: {
      [recordId(6)]: 'not_signed',
      [recordId(11)]: 'matches',
      [recordId(12)]: 'matches',
      [recordId(13)]: 'matches',
    },
    order: [6, 11, 12, 13].map(recordId),
  };
};

add('replay_pass', (sc) => {
  replayScenario(sc);
});

// The archived message for r12 was replaced after the Verifier signed its hash.
add('replay_archive_changed', (sc) => {
  replayScenario(sc);
  sc.archives.objects['message-12'] = 'a different message';
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = ['archive_changed'];
  sc.expected.replay.archives[recordId(12)] = 'changed';
});

// No link for r11's archive: unavailable, which does not fail the replay.
add('replay_archive_unavailable', (sc) => {
  replayScenario(sc);
  sc.archives.links = sc.archives.links.filter((r) => r !== 'message-11');
  sc.expected.replay.codes = ['archive_unavailable'];
  sc.expected.replay.archives[recordId(11)] = 'unavailable';
});

// ── Replaying sealed archives ────────────────────────────────────────────────

// Session "session-1" again, its signed records' archives now sealed (SPEC.md,
// "Replaying sealed archives"). Each signed record names the sealed object's
// SHA-256 and its keyed commitment as message_hash. The replay is given the
// organization's laptop key and trusts its offline backup key without
// holding it: r11 and r12 open, r13 is sealed to the backup key only. A
// record's `body` replaces the archived object's.
const sealedReplayScenario = (sc, sealedRecords = {}) => {
  replayScenario(sc);
  const records = { ...SEALED.records, ...sealedRecords };
  for (const i of [11, 12, 13]) {
    const v = records[`r${i}`];
    const body =
      v.body ??
      JSON.stringify({
        messageId: `message-${i}`,
        encryptedEnvelope: v.envelope,
      });
    const messageHash = v.messageHash ?? v.commitment;
    sc.signed[i] = signedRecord(i, {
      changes: {
        correlation_id: 'session-1',
        message_hash: messageHash,
        archive_sha256: sha(body),
      },
    });
    resign(sc, i, { correlation_id: 'session-1', message_hash: messageHash });
    sc.archives.objects[`message-${i}`] = body;
  }
  if (SEALED.organization !== ORG) {
    throw new Error('sealed replay vectors are for another organization');
  }
  sc.expected.replay.keys = ['org-a laptop'];
  sc.expected.replay.trusted = ['org-a offline backup'];
  sc.expected.replay.codes = ['sealed_not_opened'];
  sc.expected.replay.sealed = {
    [recordId(11)]: 'opened/matches',
    [recordId(12)]: 'opened/matches',
    [recordId(13)]: 'not_opened',
  };
};

add('replay_sealed', (sc) => {
  sealedReplayScenario(sc);
});

// r12's signed message_hash is not the keyed commitment of what it seals.
add('replay_sealed_commitment_mismatch', (sc) => {
  sealedReplayScenario(sc, {
    r12: { ...SEALED.records.r12, messageHash: sha('another message') },
  });
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = [
    'sealed_commitment_mismatch',
    'sealed_not_opened',
  ];
  sc.expected.replay.sealed[recordId(12)] = 'opened/mismatch';
});

// r11 is also sealed to a key the replay was neither given nor told to trust.
add('replay_sealed_untrusted_recipient', (sc) => {
  sealedReplayScenario(sc, { r11: SEALED.records.r11_untrusted });
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = [
    'sealed_not_opened',
    'sealed_untrusted_recipient',
  ];
  sc.expected.replay.sealed[recordId(11)] = 'refused';
});

// r13 is sealed to the organization's AWS KMS key alone; the replay trusts
// that key with its ARN and opens r13 through an unwrapper (the Go checker's
// --unwrap-command; its test uses the vectors' RSA key).
add('replay_sealed_kms', (sc) => {
  sealedReplayScenario(sc, { r13: SEALED.records.r13_kms });
  sc.expected.replay.trusted = ['org-a offline backup', 'org-a aws kms key'];
  sc.expected.replay.codes = [];
  sc.expected.replay.sealed[recordId(13)] = 'opened/matches';
});

// r13 is sealed to two KMS keys, and the first key's holder refuses (the key
// is disabled, or the reader can't assume its role): the replay opens r13
// through the second key rather than stopping at the first.
add('replay_sealed_kms_two_keys', (sc) => {
  sealedReplayScenario(sc, { r13: SEALED.records.r13_kms_two });
  sc.expected.replay.trusted = [
    'org-a offline backup',
    'org-a aws kms key (refused)',
    'org-a aws kms key 2',
  ];
  sc.expected.replay.codes = [];
  sc.expected.replay.sealed[recordId(13)] = 'opened/matches';
});

// r12 is sealed for the stream's organization and org B together; the replay
// trusts org B's key, so it opens.
add('replay_sealed_two_organizations', (sc) => {
  sealedReplayScenario(sc, { r12: SEALED.records.r12_two_orgs });
  sc.expected.replay.trusted = ['org-a offline backup', 'org-b laptop'];
});

// r12 is sealed for another organization, to a key the replay holds.
add('replay_sealed_other_organization', (sc) => {
  sealedReplayScenario(sc, { r12: SEALED.records.r12_other_org });
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = ['sealed_not_opened', 'sealed_refused'];
  sc.expected.replay.sealed[recordId(12)] = 'refused';
});

// r11's row also has sealed policy checks (SPEC.md, "Replaying sealed
// archives"): its metadata.seal names the checks object's envelope hash, and
// the export links the object by log id. `checks` is the sealed-v4 vector
// for them; `body` replaces the stored object; `link: false` leaves the
// export without a link.
const sealedChecksScenario = (sc, checks, { body, link = true } = {}) => {
  sealedReplayScenario(sc);
  const id = recordId(11);
  const row = JSON.parse(sc.texts[11]);
  sc.texts[11] = recordText(11, {
    ...row,
    metadata: {
      seal: {
        checks: `checks-${id}`,
        checksSha256: checks.envelopeSha256,
        checksStatus: 'sealed',
      },
    },
  });
  sc.archives.objects[`checks:${id}`] =
    body ??
    JSON.stringify({ messageId: id, encryptedEnvelope: checks.envelope });
  sc.checks = { links: link ? [id] : [] };
  sc.expected.replay.checks = { [id]: 'opened' };
};

add('replay_sealed_checks', (sc) => {
  sealedChecksScenario(sc, SEALED.checks.r11);
});

// The checks are sealed to the organization's AWS KMS key alone, opened
// through an unwrapper.
add('replay_sealed_checks_kms', (sc) => {
  sealedChecksScenario(sc, SEALED.checks.r11_kms);
  sc.expected.replay.trusted = ['org-a offline backup', 'org-a aws kms key'];
});

// The stored checks object is not the one the row's metadata names.
add('replay_sealed_checks_changed', (sc) => {
  sealedChecksScenario(sc, SEALED.checks.r11, {
    body: JSON.stringify({
      messageId: recordId(11),
      encryptedEnvelope: SEALED.checks.r11_kms.envelope,
    }),
  });
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = ['sealed_checks_changed', 'sealed_not_opened'];
  sc.expected.replay.checks[recordId(11)] = 'changed';
});

// The export has no link for the checks: a warning.
add('replay_sealed_checks_unavailable', (sc) => {
  sealedChecksScenario(sc, SEALED.checks.r11, { link: false });
  sc.expected.replay.codes = ['sealed_checks_unavailable', 'sealed_not_opened'];
  sc.expected.replay.checks[recordId(11)] = 'unavailable';
});

// The KMS-sealed checks with no unwrapper given: not opened, a warning.
add('replay_sealed_checks_not_opened', (sc) => {
  sealedChecksScenario(sc, SEALED.checks.r11_kms);
  sc.expected.replay.trusted = [
    'org-a offline backup',
    'org-a aws kms key (no unwrapper)',
  ];
  sc.expected.replay.codes = ['sealed_checks_not_opened', 'sealed_not_opened'];
  sc.expected.replay.checks[recordId(11)] = 'not_opened';
});

// The checks are sealed for the stream's organization and org B together: a
// row's checks are its own organization's alone, so they are refused.
add('replay_sealed_checks_two_organizations', (sc) => {
  sealedChecksScenario(sc, SEALED.checks.r11_two_orgs);
  sc.expected.replay.trusted = ['org-a offline backup', 'org-b laptop'];
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = ['sealed_checks_refused', 'sealed_not_opened'];
  sc.expected.replay.checks[recordId(11)] = 'refused';
});

// r12's archived object is an older envelope (v3) Spellguard can read: not
// sealed, a warning, since the organization may have sealed only later.
add('replay_sealed_older_format', (sc) => {
  sealedReplayScenario(sc, {
    r12: {
      ...SEALED.records.r12,
      body: JSON.stringify({
        messageId: 'message-12',
        encryptedEnvelope: JSON.stringify({
          version: 3,
          nonce: 'bm9uY2U=',
          ciphertext: 'Y2lwaGVydGV4dA==',
          wrappedDEK: { kms: 'a21z', management: 'bWFuYWdlbWVudA==' },
        }),
      }),
    },
  });
  sc.expected.replay.codes = ['sealed_not_opened', 'sealed_not_sealed'];
  sc.expected.replay.sealed[recordId(12)] = 'not_sealed';
});

// r12's envelope says version 4 twice, the last time as 3: neither sealed nor
// an older format, so refused rather than read as v3.
add('replay_sealed_ambiguous_version', (sc) => {
  const v = SEALED.records.r12;
  sealedReplayScenario(sc, {
    r12: {
      ...v,
      body: JSON.stringify({
        messageId: 'message-12',
        encryptedEnvelope: `${v.envelope.slice(0, -1)},"version":3}`,
      }),
    },
  });
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = ['sealed_not_opened', 'sealed_refused'];
  sc.expected.replay.sealed[recordId(12)] = 'refused';
});

// r12's signature is not the Verifier's: its sealed archive is never opened.
add('replay_sealed_signature_invalid', (sc) => {
  sealedReplayScenario(sc);
  const s = sc.signed[12].signature;
  sc.texts[12] = recordText(12, {
    ...JSON.parse(sc.texts[12]),
    verifier_signature: `${s.slice(0, -2)}${s.endsWith('00') ? '01' : '00'}`,
  });
  const { replay } = sc.expected;
  fail(sc, ['signature_invalid'], { ok: 9, tampered: 1 });
  sc.expected.replay = replay;
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 7, invalid: 1 };
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = ['sealed_not_opened', 'signature_invalid'];
  sc.expected.replay.archives[recordId(12)] = 'not_signed';
  delete sc.expected.replay.sealed[recordId(12)];
});

// A forged line for r13 ahead of its real one: unsigned, with another sender
// and r12's sealed archive, and a signed_record naming that archive. It must
// not borrow the real line's valid signature: the export fails, and the
// replay neither matches nor opens the forged line's archive.
add('replay_duplicate_record', (sc) => {
  sealedReplayScenario(sc);
  const row = JSON.parse(sc.texts[13]);
  const signed = JSON.parse(sc.signed[13].text);
  const v12 = SEALED.records.r12;
  sc.pending = sc.pending.filter((i) => i !== 13);
  sc.extraLines.push(
    {
      id: recordId(13),
      checkpoint_seq: null,
      record: JSON.stringify({
        ...row,
        sender_id: 'mallory',
        archive_ref: 'message-12',
        message_hash: v12.commitment,
        verifier_signature: null,
      }),
      signed_record: JSON.stringify({
        ...signed,
        archive_ref: 'message-12',
        message_hash: v12.commitment,
        archive_sha256: sha(sc.archives.objects['message-12']),
      }),
    },
    {
      id: recordId(13),
      checkpoint_seq: null,
      record: sc.texts[13],
      signed_record: sc.signed[13].text,
    },
  );
  const { replay } = sc.expected;
  fail(sc, ['record_duplicated'], { pending: 1, tampered: 2 });
  sc.expected.replay = replay;
  sc.expected.replay.ok = false;
  sc.expected.replay.codes = ['record_duplicated', 'sealed_not_opened'];
  sc.expected.replay.order = [6, 11, 12, 13, 13].map(recordId);
  sc.expected.replay.line_archives = [
    'not_signed',
    'matches',
    'matches',
    'not_signed',
    'matches',
  ];
});

// ── Evidence Layer: capsules and CLL checkpoints ─────────────────────────────

const CAPSULE_COUNTS = { valid: 8, none: 4, unverified: 0, invalid: 0 };
const CLL_ALL = { count: 3, last_seq: 5 };

/**
 * Turns on what a Verifier with capsules and a writer with CLL checkpoints
 * produce: a capsule for every signed record (r7 to r14), and a CLL
 * checkpoint for every records object (seq 1, 2 and 5).
 */
const evidence = (sc) => {
  sc.capsules = { ...CAPSULES };
  sc.cll = {
    key: CLL_KEY,
    signWith: CLL_KEY,
    keyBody: null,
    logId: null,
    omit: new Set(),
    omitS3: new Set(),
    omitManifest: new Set(),
    versionOverrides: {},
    extraVersions: [],
    deleteMarkers: [],
    leafOverride: null,
    checkpointAt: null,
    skip: new Set(),
    newSegmentAt: new Set(),
  };
  expect(sc);
};
const expect = (
  sc,
  { ok = true, codes = [], counts = {}, capsules = {}, cll = CLL_ALL } = {},
) => {
  sc.expected = {
    ok,
    counts: { ...PASS_COUNTS, ...counts },
    codes,
    capsules: { ...CAPSULE_COUNTS, ...capsules },
    cll,
  };
};
const capsuleFails = (sc, code, i, counts = { ok: 9, tampered: 1 }) => {
  expect(sc, {
    ok: false,
    codes: [code],
    counts,
    capsules: { valid: 7, invalid: 1 },
  });
};

// r9's capsule text changed after sealing: its id no longer recomputes.
const tamperedCapsule9 = (() => {
  const value = JSON.parse(CAPSULES[9].text);
  value[AUDIT_RECORD_MEMBER].response_level = 'block';
  return { ...CAPSULES[9], text: JSON.stringify(value) };
})();
const extraMember9 = await makeCapsule(9, { members: { note: 'not ours' } });
const wrongDisposition9 = await makeCapsule(9, {
  members: { disposition: disposition('block') },
});
const otherIdEnvelope10 = await makeCapsule(10, {
  envelopeOver: CAPSULES[11].id,
});
const otherKey11 = await makeCapsule(11, { key: OTHER_KEY });
const otherOperator13 = await makeCapsule(13, {
  members: { operator: OTHER_ORG },
});

add('evidence_pass', (sc) => {
  evidence(sc);
});

add('capsule_tampered', (sc) => {
  evidence(sc);
  sc.capsules[9] = tamperedCapsule9;
  capsuleFails(sc, 'capsule_invalid', 9);
});

// A valid capsule, but not one a Spellguard Verifier states.
add('capsule_extra_member', (sc) => {
  evidence(sc);
  sc.capsules[9] = extraMember9;
  capsuleFails(sc, 'capsule_invalid', 9);
});

add('capsule_disposition_wrong', (sc) => {
  evidence(sc);
  sc.capsules[9] = wrongDisposition9;
  capsuleFails(sc, 'capsule_invalid', 9);
});

add('capsule_envelope_missing', (sc) => {
  evidence(sc);
  sc.capsules[10] = { ...CAPSULES[10], envelope: undefined };
  capsuleFails(sc, 'capsule_signature_invalid', 10);
});

add('capsule_envelope_other_capsule', (sc) => {
  evidence(sc);
  sc.capsules[10] = otherIdEnvelope10;
  capsuleFails(sc, 'capsule_signature_invalid', 10);
});

// Signed with a key the export does not hold as a Verifier key.
add('capsule_key_unknown', (sc) => {
  evidence(sc);
  sc.capsules[11] = otherKey11;
  expect(sc, {
    codes: ['capsule_key_unknown'],
    capsules: { valid: 7, unverified: 1 },
  });
});

// A pending record whose capsule names another organization.
add('capsule_field_mismatch', (sc) => {
  evidence(sc);
  sc.capsules[13] = otherOperator13;
  capsuleFails(sc, 'capsule_field_mismatch', 13, { pending: 1, tampered: 1 });
  sc.expected.capsuleDiffs = {
    [recordId(13)]: [{ field: 'operator', now: ORG, was: OTHER_ORG }],
  };
});

// The Verifier key was published after r7 to r9: it cannot vouch for their
// signatures or their capsules.
add('capsule_predates_key', (sc) => {
  evidence(sc);
  sc.keys.uploadedAt = recordAt(10) - 30_000;
  expect(sc, {
    codes: ['capsule_predates_key', 'signature_predates_key'],
    capsules: { valid: 5, unverified: 3 },
  });
  sc.expected.signatures = { ...BASE_SIGNATURES, valid: 5, unverified: 3 };
});

// ── Human approval capsules (SPEC.md, "Human approval capsules") ────────────

/** Management's audit key: a deterministic Ed25519 key and its key object. */
function managementKey(label) {
  const seed = createHash('sha256').update(label, 'utf8').digest();
  const identity = createEd25519Identity(new Uint8Array(seed));
  const publicKey = Buffer.from(identity.publicKey).toString('hex');
  const keyId = shaBytes(identity.publicKey).slice(0, 16);
  return {
    identity,
    keyId,
    objectKey: `${KEYS_PREFIX}${keyId}.json`,
    body: `${JSON.stringify({
      format: 1,
      kind: 'management-audit-key',
      algorithm: 'ed25519',
      key_id: keyId,
      public_key: publicKey,
    })}\n`,
  };
}

const MANAGEMENT_KEY = managementKey(
  'spellguard audit-verify test management key 1',
);

/** Record 6 is a person's approval in the human approval scenarios. */
const HUMAN = 6;
const HUMAN_APPROVAL_ID = uuid(0x6000);
/** The approval statement as Management writes it: one line, salted. */
const humanStatement = (login = 'rhea-reviewer') =>
  JSON.stringify({
    format: 1,
    kind: 'human-approval',
    approval_id: HUMAN_APPROVAL_ID,
    method: 'pr_review',
    decision: 'accept',
    approver: { github_login: login, github_user_id: 4242, user_id: null },
    repo: 'acme/api',
    pull_request_id: 9001,
    pr_number: 42,
    subject_sha: sha('commit 42').slice(0, 40),
    decided_at: iso(recordAt(HUMAN)),
    salt: sha('salt 6'),
  });
const HUMAN_STATEMENT = humanStatement();

/** The audit row's values for the approval, as the capsule states them. */
const humanValues = (verifierId = 'management-worker') => ({
  id: recordId(HUMAN),
  agent_id: 'human-approval',
  direction: 'inbound',
  sender_id: 'github-review',
  recipient_id: ORG,
  timestamp: iso(recordAt(HUMAN)),
  message_hash: sha(HUMAN_STATEMENT),
  attestation_level: 'unilateral',
  correlation_id: HUMAN_APPROVAL_ID,
  event_type: 'hitl.accepted',
  response_level: 'allow',
  policy_checks: [],
  archive_ref: null,
  archive_sha256: null,
  verifier_id: verifierId,
});

/** The approval's record text; `statement` is what its metadata holds. */
const humanRecordText = (
  statement = HUMAN_STATEMENT,
  verifierId = undefined,
) => {
  // The record keeps Postgres' own timestamp text; the capsule's is the same
  // instant in RFC 3339.
  const {
    archive_sha256: _a,
    timestamp: _t,
    ...values
  } = humanValues(verifierId);
  return recordText(HUMAN, {
    ...values,
    verifier_signature: '',
    severity: 'info',
    metadata: { approval_statement: statement },
  });
};

/** The approval stated as a capsule, signed by `identity`. */
async function makeHumanCapsule({
  decision = 'accept',
  identity = MANAGEMENT_KEY.identity,
  verifierId = undefined,
} = {}) {
  const values = humanValues(verifierId);
  const sealed = await sealCapsule({
    spec_version: 'draft-mih-scitt-agent-action-capsule-05',
    format_version: '4',
    canonicalization_id: 'jcs',
    action_id: values.id,
    action_type: 'decide',
    operator: ORG,
    developer: values.agent_id,
    timestamp: values.timestamp,
    disposition: { approver: 'human', decision, human_disposed: true },
    assurance: {
      attestation_mode: 'self_attested',
      effect_mode: 'not_applicable',
      ledger_mode: 'standalone',
    },
    constraints: [],
    [AUDIT_RECORD_MEMBER]: { format: 1, ...values },
  });
  return {
    text: JSON.stringify(sealed),
    id: sealed.capsule_id,
    envelope: Buffer.from(signCapsuleId(sealed.capsule_id, identity)).toString(
      'hex',
    ),
  };
}

const HUMAN_CAPSULE = await makeHumanCapsule();
const humanByVerifierKey = await makeHumanCapsule({
  identity: createEd25519Identity(KEY.privateKey),
});
const humanWrongDecision = await makeHumanCapsule({ decision: 'reject' });
const humanAsVerifier = await makeHumanCapsule({
  identity: createEd25519Identity(KEY.privateKey),
  verifierId: 'verifier-test',
});

/** Record 6 becomes a person's approval, stated by Management. */
const humanApproval = (sc) => {
  evidence(sc);
  sc.texts[HUMAN] = humanRecordText();
  sc.capsules[HUMAN] = HUMAN_CAPSULE;
  sc.managementKey = {
    key: MANAGEMENT_KEY,
    inManifest: true,
    uploadedAt: KEY_UPLOADED,
  };
  expect(sc, { capsules: { valid: 9, none: 3 } });
};

add('human_approval_pass', (sc) => {
  humanApproval(sc);
});

// The approval statement names someone else than the one the capsule
// committed to: changed before its checkpoint, so only the capsule shows it.
add('human_approval_statement_changed', (sc) => {
  humanApproval(sc);
  const changed = humanStatement('someone-else');
  sc.texts[HUMAN] = humanRecordText(changed);
  expect(sc, {
    ok: false,
    codes: ['capsule_field_mismatch'],
    counts: { ok: 9, tampered: 1 },
    capsules: { valid: 8, none: 3, invalid: 1 },
  });
  sc.expected.capsuleDiffs = {
    [recordId(HUMAN)]: [
      {
        field: 'metadata.approval_statement',
        now: `sha256 ${sha(changed)}`,
        was: `sha256 ${sha(HUMAN_STATEMENT)}`,
      },
    ],
  };
});

// The statement is gone: the record no longer names the person.
add('human_approval_statement_removed', (sc) => {
  humanApproval(sc);
  sc.texts[HUMAN] = recordText(HUMAN, {
    ...(({ archive_sha256: _a, timestamp: _t, ...v }) => v)(humanValues()),
    verifier_signature: '',
    metadata: {},
  });
  expect(sc, {
    ok: false,
    codes: ['capsule_field_mismatch'],
    counts: { ok: 9, tampered: 1 },
    capsules: { valid: 8, none: 3, invalid: 1 },
  });
  sc.expected.capsuleDiffs = {
    [recordId(HUMAN)]: [
      {
        field: 'metadata.approval_statement',
        now: null,
        was: `sha256 ${sha(HUMAN_STATEMENT)}`,
      },
    ],
  };
});

// A Verifier key never vouches for a person's decision.
add('human_approval_verifier_key', (sc) => {
  humanApproval(sc);
  sc.capsules[HUMAN] = humanByVerifierKey;
  expect(sc, {
    codes: ['capsule_key_unknown'],
    capsules: { valid: 8, none: 3, unverified: 1 },
  });
});

// A person's decision is Management's to state. A Verifier's record cannot
// carry one, even one its own trusted key signed.
add('human_approval_verifier_id_wrong', (sc) => {
  humanApproval(sc);
  sc.texts[HUMAN] = humanRecordText(HUMAN_STATEMENT, 'verifier-test');
  sc.capsules[HUMAN] = humanAsVerifier;
  expect(sc, {
    ok: false,
    codes: ['capsule_invalid'],
    counts: { ok: 9, tampered: 1 },
    capsules: { valid: 8, none: 3, invalid: 1 },
  });
});

// An export that does not name Management's key cannot vouch for it.
add('human_approval_key_absent', (sc) => {
  humanApproval(sc);
  sc.managementKey.inManifest = false;
  expect(sc, {
    codes: ['capsule_key_unknown'],
    capsules: { valid: 8, none: 3, unverified: 1 },
  });
});

// The disposition must be the one its event type gives.
add('human_approval_disposition_wrong', (sc) => {
  humanApproval(sc);
  sc.capsules[HUMAN] = humanWrongDecision;
  expect(sc, {
    ok: false,
    codes: ['capsule_invalid'],
    counts: { ok: 9, tampered: 1 },
    capsules: { valid: 8, none: 3, invalid: 1 },
  });
});

// ── Management statements (SPEC.md, "Management statements") ────────────────

/** Record 4 is a Management statement in the management_statement scenarios. */
const STATEMENT = 4;
const STATEMENT_AGENT = uuid(0x2001);
const STATEMENT_SHA = sha('commit 4').slice(0, 40);
/** A statement as Management writes it: one line, its own kind and format. */
const statementText = (subjectSha = STATEMENT_SHA) =>
  JSON.stringify({
    kind: 'test-fact',
    format: 1,
    repository: {
      forge: 'github',
      host: 'github.com',
      id: 123456,
      name: 'acme/api',
    },
    pull_request: { id: 9001, number: 42 },
    subject_sha: subjectSha,
    count: 3,
    salt: sha('salt 4'),
  });
const STATEMENT_TEXT = statementText();
/** A failed rule, as a statement that blocks states it. */
const BLOCKING_CHECK = {
  policy_id: 'test-rule',
  decision: 'deny',
  response_level: 'block',
  severity: 'high',
};

/** The statement row's values, as its capsule states them. */
const statementValues = (changes = {}) => ({
  id: recordId(STATEMENT),
  agent_id: STATEMENT_AGENT,
  direction: 'inbound',
  sender_id: STATEMENT_AGENT,
  recipient_id: ORG,
  timestamp: iso(recordAt(STATEMENT)),
  message_hash: sha(STATEMENT_TEXT),
  attestation_level: 'unilateral',
  correlation_id: STATEMENT_SHA,
  event_type: 'test.stated',
  response_level: 'allow',
  policy_checks: [],
  archive_ref: null,
  archive_sha256: null,
  verifier_id: 'management-worker',
  ...changes,
});

/**
 * The statement's record text: the row holds its checks the way Spellguard
 * stores them, and `metadata` what the scenario gives.
 */
const statementRecordText = (
  changes = {},
  metadata = { statement: STATEMENT_TEXT },
) => {
  const {
    archive_sha256: _a,
    timestamp: _t,
    policy_checks,
    ...values
  } = statementValues(changes);
  return recordText(STATEMENT, {
    ...values,
    policy_checks: policy_checks.map((c) => ({
      policyId: c.policy_id,
      decision: c.decision,
      responseLevel: c.response_level,
      severity: c.severity,
    })),
    verifier_signature: '',
    severity: null,
    metadata,
  });
};

/**
 * The statement stated as a capsule, by a Verifier's rules, signed by
 * `identity`. `members` alter the capsule's own members before sealing.
 */
async function makeStatementCapsule({
  changes = {},
  members = {},
  identity = MANAGEMENT_KEY.identity,
} = {}) {
  const values = statementValues(changes);
  const sealed = await sealCapsule({
    spec_version: 'draft-mih-scitt-agent-action-capsule-05',
    format_version: '4',
    canonicalization_id: 'jcs',
    action_id: values.id,
    action_type: 'decide',
    operator: ORG,
    developer: values.agent_id,
    timestamp: values.timestamp,
    disposition: disposition(values.response_level),
    assurance: {
      attestation_mode: 'self_attested',
      effect_mode: 'not_applicable',
      ledger_mode: 'standalone',
    },
    constraints: constraints(values.policy_checks),
    [AUDIT_RECORD_MEMBER]: { format: 1, ...values },
    ...members,
  });
  return {
    text: JSON.stringify(sealed),
    id: sealed.capsule_id,
    envelope: Buffer.from(signCapsuleId(sealed.capsule_id, identity)).toString(
      'hex',
    ),
  };
}

const STATEMENT_CAPSULE = await makeStatementCapsule();
const GITLAB_STATEMENT_TEXT = JSON.stringify({
  kind: 'commit',
  format: 1,
  repository: {
    forge: 'gitlab',
    host: 'gitlab.com',
    id: 4242,
    name: 'acme/platform/api',
  },
  pull_request: { id: 987654, number: 12 },
  commit: {
    sha: STATEMENT_SHA,
    branch_digest: sha('branch\nfeat/gitlab'),
    arrival: 'made',
  },
  salt: sha('salt gitlab 4'),
});
const GITLAB_STATEMENT_CHANGES = {
  event_type: 'commit.reported',
  message_hash: sha(GITLAB_STATEMENT_TEXT),
};
const GITLAB_STATEMENT_CAPSULE = await makeStatementCapsule({
  changes: GITLAB_STATEMENT_CHANGES,
});
const BLOCKED_CHANGES = {
  response_level: 'block',
  policy_checks: [BLOCKING_CHECK],
};
const blockedStatement = await makeStatementCapsule({
  changes: BLOCKED_CHANGES,
});
const statementByVerifierKey = await makeStatementCapsule({
  identity: createEd25519Identity(KEY.privateKey),
});
const statementByOtherKey = await makeStatementCapsule({
  identity: createEd25519Identity(OTHER_KEY.privateKey),
});
const statementWrongDisposition = await makeStatementCapsule({
  members: { disposition: disposition('block') },
});
const PERSON_EVENT = { event_type: 'hitl.accepted' };
const statementPersonEvent = await makeStatementCapsule({
  changes: PERSON_EVENT,
});
const statementAsPerson = await makeStatementCapsule({
  members: {
    disposition: {
      approver: 'human',
      decision: 'accept',
      human_disposed: true,
    },
    constraints: [],
  },
});
/** r9's Verifier capsule, its envelope signed with Management's key. */
const verifierByManagementKey = await (async () => {
  const capsule = CAPSULES[9];
  return {
    ...capsule,
    envelope: Buffer.from(
      signCapsuleId(capsule.id, MANAGEMENT_KEY.identity),
    ).toString('hex'),
  };
})();

/** Record 4 becomes a Management statement, stated by Management. */
const managementStatement = (sc) => {
  evidence(sc);
  sc.texts[STATEMENT] = statementRecordText();
  sc.capsules[STATEMENT] = STATEMENT_CAPSULE;
  sc.managementKey = {
    key: MANAGEMENT_KEY,
    inManifest: true,
    uploadedAt: KEY_UPLOADED,
  };
  expect(sc, { capsules: { valid: 9, none: 3 } });
};
const statementUnverified = (sc) => {
  expect(sc, {
    codes: ['capsule_key_unknown'],
    capsules: { valid: 8, none: 3, unverified: 1 },
  });
};
const statementInvalid = (sc, code) => {
  expect(sc, {
    ok: false,
    codes: [code],
    counts: { ok: 9, tampered: 1 },
    capsules: { valid: 8, none: 3, invalid: 1 },
  });
};

add('management_statement_pass', (sc) => {
  managementStatement(sc);
});

// A statement that blocks: its disposition and constraints follow from its
// response level and rule results, as a Verifier's do.
add('management_statement_blocked', (sc) => {
  managementStatement(sc);
  sc.texts[STATEMENT] = statementRecordText(BLOCKED_CHANGES);
  sc.capsules[STATEMENT] = blockedStatement;
});

// The statement says something else than the capsule committed to: changed
// before its checkpoint, so only the capsule shows it.
add('management_statement_changed', (sc) => {
  managementStatement(sc);
  const changed = statementText(sha('another commit').slice(0, 40));
  sc.texts[STATEMENT] = statementRecordText({}, { statement: changed });
  statementInvalid(sc, 'capsule_field_mismatch');
  sc.expected.capsuleDiffs = {
    [recordId(STATEMENT)]: [
      {
        field: 'metadata.statement',
        now: `sha256 ${sha(changed)}`,
        was: `sha256 ${sha(STATEMENT_TEXT)}`,
      },
    ],
  };
});

// The statement is gone: the record no longer states what was committed to.
add('management_statement_removed', (sc) => {
  managementStatement(sc);
  sc.texts[STATEMENT] = statementRecordText({}, {});
  statementInvalid(sc, 'capsule_field_mismatch');
  sc.expected.capsuleDiffs = {
    [recordId(STATEMENT)]: [
      {
        field: 'metadata.statement',
        now: null,
        was: `sha256 ${sha(STATEMENT_TEXT)}`,
      },
    ],
  };
});

// A capsule that claims to be Management's (verifier_id management-worker),
// signed with a trusted Verifier key: never valid.
add('management_statement_verifier_key', (sc) => {
  managementStatement(sc);
  sc.capsules[STATEMENT] = statementByVerifierKey;
  statementUnverified(sc);
});

// The same claim, signed with a key the export does not hold at all.
add('management_statement_other_key', (sc) => {
  managementStatement(sc);
  sc.capsules[STATEMENT] = statementByOtherKey;
  statementUnverified(sc);
});

// An export that does not name Management's key cannot vouch for it.
add('management_statement_key_absent', (sc) => {
  managementStatement(sc);
  sc.managementKey.inManifest = false;
  statementUnverified(sc);
});

// Management's key vouches for a statement from the key's upload time on.
// S3 records that time to the second; the checkers compare it with the
// capsule's time to the millisecond. A statement signed at the very instant
// of the upload verifies, which is what Management relies on when it signs
// from the upload time it read back from S3 (#2317).
add('management_statement_at_key_upload', (sc) => {
  managementStatement(sc);
  sc.managementKey.uploadedAt = recordAt(STATEMENT);
});

// One millisecond earlier than the key's upload, the key cannot vouch for it.
// S3 gives whole seconds, so in practice this is a statement at :59.999 and a
// key at :00.000; here the key moves instead of the statement, which pins the
// same millisecond comparison.
add('management_statement_ms_before_key_upload', (sc) => {
  managementStatement(sc);
  sc.managementKey.uploadedAt = recordAt(STATEMENT) + 1;
  expect(sc, {
    codes: ['capsule_predates_key'],
    capsules: { valid: 8, none: 3, unverified: 1 },
  });
});

// A selection bundle (SPEC.md, "Selection bundles"): the records about one
// change, which Spellguard chose from its index, with every checkpoint link
// and the empty records range, so no record outside the selection is
// required. Here: the Management statement r4, the signed r7, and r13, not
// checkpointed yet. Each verifies as in a full export; r2 and r3, deleted, and
// every other record are outside the range, so none is missing or deleted.
// Both checkers say once that a selection cannot be shown to be complete.
add('selection_bundle', (sc) => {
  managementStatement(sc);
  sc.present = [STATEMENT, 7];
  sc.pending = [13];
  sc.manifest.records = { from_seq: 1, to_seq: 0, pending: false };
  sc.manifest.selection = {
    kind: 'change',
    repository: 'acme/api',
    pull_request: 7,
    summary: 'change.json',
  };
  expect(sc, {
    codes: ['selection'],
    counts: { ok: 2, pending: 1, deleted: 0 },
    capsules: { valid: 3, none: 0 },
  });
});

// A GitLab selection bundle (#2282 G11-Export): a signed GitLab commit
// statement with a nested namespace path (`acme/platform/api`), `forge: gitlab`,
// `host: gitlab.com`, and `pull_request: { id, number: iid }`. Both the Go and
// TypeScript audit checkers verify it offline identically to a GitHub bundle.
add('gitlab_selection_bundle', (sc) => {
  managementStatement(sc);
  sc.texts[STATEMENT] = statementRecordText(GITLAB_STATEMENT_CHANGES, {
    statement: GITLAB_STATEMENT_TEXT,
  });
  sc.capsules[STATEMENT] = GITLAB_STATEMENT_CAPSULE;
  sc.present = [STATEMENT, 7];
  sc.pending = [13];
  sc.manifest.records = { from_seq: 1, to_seq: 0, pending: false };
  sc.manifest.selection = {
    kind: 'change',
    forge: 'gitlab',
    host: 'gitlab.com',
    repository: 'acme/platform/api',
    pull_request: 12,
    summary: 'change.json',
  };
  expect(sc, {
    codes: ['selection'],
    counts: { ok: 2, pending: 1, deleted: 0 },
    capsules: { valid: 3, none: 0 },
  });
});

// The disposition must be the one the response level gives.
add('management_statement_disposition_wrong', (sc) => {
  managementStatement(sc);
  sc.capsules[STATEMENT] = statementWrongDisposition;
  statementInvalid(sc, 'capsule_invalid');
});

// A person's decision event is never a Management statement.
add('management_statement_person_event', (sc) => {
  managementStatement(sc);
  sc.texts[STATEMENT] = statementRecordText(PERSON_EVENT);
  sc.capsules[STATEMENT] = statementPersonEvent;
  statementInvalid(sc, 'capsule_invalid');
});

// A statement is not a person's decision: an approver of human needs a
// hitl.accepted or hitl.rejected event.
add('management_statement_as_person', (sc) => {
  managementStatement(sc);
  sc.capsules[STATEMENT] = statementAsPerson;
  statementInvalid(sc, 'capsule_invalid');
});

// Management's key never vouches for a Verifier's capsule.
add('capsule_management_key', (sc) => {
  managementStatement(sc);
  sc.capsules[9] = verifierByManagementKey;
  statementUnverified(sc);
});

// One checkpoint per run: seq 1 ends its segment, and one run added seq 2
// and seq 5 to the next segment, so seq 2 has no checkpoint of its own.
add('cll_checkpoint_per_run', (sc) => {
  evidence(sc);
  sc.cll.checkpointAt = new Set();
  expect(sc, { cll: { count: 2, last_seq: 5 } });
});

// The second segment starts at seq 5: seq 2's records are in no log.
add('cll_segment_gap', (sc) => {
  evidence(sc);
  sc.cll.skip = new Set([2]);
  sc.cll.newSegmentAt = new Set([5]);
  expect(sc, {
    ok: false,
    codes: ['cll_root_mismatch'],
    cll: { count: 2, last_seq: 5 },
  });
});

// The writer has not reached seq 5 yet.
add('cll_pending', (sc) => {
  evidence(sc);
  sc.cll.omit = new Set([5]);
  expect(sc, { codes: ['cll_pending'], cll: { count: 2, last_seq: 2 } });
});

// CLL checkpoint 5 follows checkpoint 2, which is not in the bucket.
add('cll_checkpoint_hidden', (sc) => {
  evidence(sc);
  sc.cll.omit = new Set([2]);
  expect(sc, {
    ok: false,
    codes: ['cll_root_mismatch'],
    cll: { count: 2, last_seq: 5 },
  });
});

// Spellguard lists CLL checkpoint 2, but the bucket does not hold it.
add('cll_checkpoint_missing', (sc) => {
  evidence(sc);
  sc.cll.omitS3 = new Set([2]);
  expect(sc, {
    ok: false,
    codes: ['cll_checkpoint_missing', 'cll_root_mismatch'],
    cll: { count: 2, last_seq: 5 },
  });
});

// The log was built over a forged leaf in seq 2, so its roots from seq 2 on
// do not match the records the JSON checkpoints list.
add('cll_root_mismatch', (sc) => {
  evidence(sc);
  sc.cll.leafOverride = (seq, leaves) =>
    seq === 2 ? [sha('forged record'), ...leaves.slice(1)] : leaves;
  expect(sc, { ok: false, codes: ['cll_root_mismatch'] });
});

add('cll_not_locked', (sc) => {
  evidence(sc);
  sc.cll.versionOverrides[2] = { lock_mode: null, retain_until: null };
  expect(sc, {
    ok: false,
    codes: ['cll_checkpoint_invalid'],
    cll: { count: 2, last_seq: 5 },
  });
});

// Another version written on top of locked CLL checkpoint 1.
add('cll_extra_version', (sc) => {
  evidence(sc);
  sc.cll.extraVersions.push((built) => ({
    key: built[0].key,
    version_id: 'c1-b',
    last_modified: iso(Date.parse(built[0].lastModified) + HOUR),
    lock_mode: 'COMPLIANCE',
    retain_until: built[0].retainUntil,
    body_hex: built[1].bodyHex,
  }));
  expect(sc, {
    ok: false,
    codes: ['cll_checkpoint_invalid'],
    cll: { count: 2, last_seq: 5 },
  });
});

add('cll_delete_marker', (sc) => {
  evidence(sc);
  sc.cll.deleteMarkers.push((built) => ({
    key: built[1].key,
    version_id: 'c2-dm',
    last_modified: iso(Date.parse(built[1].lastModified) + HOUR),
  }));
  expect(sc, {
    ok: false,
    codes: ['cll_checkpoint_invalid'],
    cll: { count: 2, last_seq: 5 },
  });
});

add('cll_unexpected_object', (sc) => {
  evidence(sc);
  sc.cll.extraVersions.push(() => ({
    key: `${CLL_PREFIX}notes.txt`,
    version_id: 'n1',
    last_modified: iso(T0),
    lock_mode: 'COMPLIANCE',
    retain_until: iso(T0 + HOUR),
    body: 'notes\n',
  }));
  expect(sc, { ok: false, codes: ['cll_checkpoint_invalid'] });
});

// Valid CLL checkpoints, signed by a key other than the published one.
add('cll_wrong_key', (sc) => {
  evidence(sc);
  sc.cll.signWith = OTHER_CLL_KEY;
  expect(sc, {
    ok: false,
    codes: ['cll_checkpoint_invalid'],
    cll: { count: 0, last_seq: null },
  });
});

// The CLL key object says it is a Verifier key: it cannot be trusted.
add('cll_key_wrong_kind', (sc) => {
  evidence(sc);
  sc.cll.keyBody = cllKey(
    'spellguard audit-verify test CLL key 1',
    'verifier-audit-key',
  ).body;
  expect(sc, {
    ok: false,
    codes: ['cll_checkpoint_invalid', 'key_invalid'],
    cll: { count: 0, last_seq: null },
  });
});

add('cll_log_mismatch', (sc) => {
  evidence(sc);
  sc.cll.logId = `spellguard.audit/${OTHER_GENERATION}/${ORG}/`;
  sc.expected = {
    ok: false,
    counts: zero,
    signatures: zeroSignatures,
    capsules: zeroCapsules,
    codes: ['url_mismatch'],
  };
});

add('empty', (sc) => {
  sc.plan = [];
  sc.present = [];
  sc.now = iso(T0);
  sc.expected = { ok: true, counts: { ...zero, pending: 2 }, codes: [] };
});

// ── Write ────────────────────────────────────────────────────────────────────

rmSync(OUT, { recursive: true, force: true });
for (const sc of scenarios) await render(sc);
console.log(`wrote ${scenarios.length} scenarios to ${OUT}`);
