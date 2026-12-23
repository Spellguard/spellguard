// SPDX-License-Identifier: Apache-2.0
//
// Writes the sealed-archive (v4) known-answer vectors into vectors.json.
// Deterministic: every random input is fixed (RSA-OAEP included, through a
// fixed seed), so running it twice produces the same bytes. The sealer in
// @spellguard/sealed-archive (TypeScript) must reproduce each envelope byte
// for byte, and both openers (TypeScript and Go) must open it and refuse
// every negative case with the code named here.
//
//   pnpm exec tsx packages/audit-verify/testdata/sealed-v4/generate.ts
//   pnpm exec biome format --write packages/audit-verify/testdata/sealed-v4
//
// Every X25519 input is derived from a label with SHA-256, so nothing here is
// a real key. The private keys are published on purpose: they exist only to
// open these vectors. The RSA test key (in vectors.json, rsaKeys) is published
// the same way, and is on both openers' refusal list.

import {
  constants,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  publicEncrypt,
} from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gcm } from '@noble/ciphers/aes.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { expand, extract } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import {
  type SealDeterminism,
  type SealInput,
  type SealRecipient,
  type TrustedKey,
  buildDisclosureWrap,
  disclosureAad,
  disclosureObjectAad,
  encodeRsaSpki,
  sealArchiveV4,
  sealedKeyId,
} from '../../../sealed-archive/src';

const DIR = dirname(fileURLToPath(import.meta.url));
const OUT = join(DIR, 'vectors.json');

const label = (s: string) =>
  new Uint8Array(createHash('sha256').update(`sealed-v4 kat: ${s}`).digest());
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const fromB64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const utf8 = (s: string) => new TextEncoder().encode(s);
const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');

const ORG_A = '00000000-0000-4000-8000-00000000000a';
const ORG_B = '00000000-0000-4000-8000-00000000000b';
const RECORD = 'msg_1764612000000_kat0001';
const LOG_ID = '6c1e2f3a-0000-4000-8000-000000000001';

function key(name: string, org: string) {
  const privateKey = label(`key ${name}`);
  const publicKey = x25519.getPublicKey(privateKey);
  return {
    name,
    org,
    privateKey,
    publicKey,
    kid: sealedKeyId(publicKey),
  };
}
type X25519Key = ReturnType<typeof key>;

const keyA1 = key('org-a laptop', ORG_A);
const keyA2 = key('org-a offline backup', ORG_A);
const keyB1 = key('org-b laptop', ORG_B);
const outsider = key('not a recipient', ORG_A);
// A test support disclosure key (SPEC.md, "Disclosure to support").
const support = key('spellguard support (test)', 'spellguard-support');
const KEYS = [keyA1, keyA2, keyB1, outsider, support];

// The RSA key standing in for an AWS KMS key (RSA_4096,
// RSAES_OAEP_SHA_256). Its private half is published on purpose, in
// vectors.json itself (rsaKeys[].privateKeyPkcs8), not as a .pem file: the
// repo ignores *.pem, and a PEM private key trips secret scanners. Each run
// reuses the committed key so the vectors stay stable.
const committedVectors = JSON.parse(
  readFileSync(join(DIR, 'vectors.json'), 'utf8'),
) as { rsaKeys: { privateKeyPkcs8: string }[] };
const rsaPrivate = createPrivateKey({
  key: Buffer.from(committedVectors.rsaKeys[0].privateKeyPkcs8, 'base64'),
  format: 'der',
  type: 'pkcs8',
});
const rsaA = {
  name: 'org-a aws kms key',
  org: ORG_A,
  privateKeyPkcs8: new Uint8Array(
    rsaPrivate.export({ type: 'pkcs8', format: 'der' }),
  ),
  publicKeySpki: new Uint8Array(
    createPublicKey(rsaPrivate).export({ type: 'spki', format: 'der' }),
  ),
  keyArn:
    'arn:aws:kms:us-east-1:111122223333:key/1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9',
};
const rsaAKid = hex(sha256(rsaA.publicKeySpki));
// A second KMS key, as after a rotation (a second template stack), for
// records sealed to two KMS keys. Made once, then reused from vectors.json
// like the first.
const rsaBPrivate = committedVectors.rsaKeys[1]
  ? createPrivateKey({
      key: Buffer.from(committedVectors.rsaKeys[1].privateKeyPkcs8, 'base64'),
      format: 'der',
      type: 'pkcs8',
    })
  : generateKeyPairSync('rsa', { modulusLength: 4096, publicExponent: 65537 })
      .privateKey;
const rsaB = {
  name: 'org-a aws kms key 2',
  org: ORG_A,
  privateKeyPkcs8: new Uint8Array(
    rsaBPrivate.export({ type: 'pkcs8', format: 'der' }),
  ),
  publicKeySpki: new Uint8Array(
    createPublicKey(rsaBPrivate).export({ type: 'spki', format: 'der' }),
  ),
  keyArn:
    'arn:aws:kms:eu-west-1:111122223333:key/0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
};
const rsaBKid = hex(sha256(rsaB.publicKeySpki));
const RSA_KEYS = [rsaA, rsaB];
const rsaKid = (k: typeof rsaA) => hex(sha256(k.publicKeySpki));

const PLAINTEXT = JSON.stringify({
  sender: 'agent-a',
  recipient: 'agent-b',
  content: 'quarterly numbers: revenue 4.2M, churn 1.1%',
  timestamp: '2026-12-01T18:00:00.000Z',
  direction: 'outbound',
  attestationLevel: 'bilateral',
});
const PROMPT = 'summarise the incident report for the board';
const CHECKS = JSON.stringify([
  {
    policyId: 'pii-email',
    decision: 'redact',
    message: 'Email address found: jane.doe@example.com',
    spans: [{ start: 41, end: 61 }],
    redactedContent: 'send the numbers to [REDACTED] by friday',
  },
]);

/**
 * RSAES-OAEP-SHA-256 (MGF1-SHA-256, empty label) with a fixed seed, so the
 * vectors reproduce. Only this generator does this; the sealer uses
 * WebCrypto's randomized RSA-OAEP.
 */
function oaepWithSeed(seedLabel: string) {
  let n = 0;
  return async (spki: Uint8Array, message: Uint8Array) => {
    const seed = label(`${seedLabel} oaep seed ${n++}`);
    return oaepEncrypt(spki, message, seed);
  };
}

function mgf1(z: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let counter = 0, at = 0; at < length; counter++, at += 32) {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(counter);
    out.set(
      sha256(Buffer.concat([z, c])).subarray(0, Math.min(32, length - at)),
      at,
    );
  }
  return out;
}

function oaepEncrypt(
  spki: Uint8Array,
  message: Uint8Array,
  seed: Uint8Array,
): Uint8Array {
  const k = 512;
  const lHash = sha256(new Uint8Array(0));
  const db = new Uint8Array(k - 32 - 1);
  db.set(lHash, 0);
  db[db.length - message.length - 1] = 0x01;
  db.set(message, db.length - message.length);
  const dbMask = mgf1(seed, db.length);
  const maskedDb = db.map((b, i) => b ^ dbMask[i]);
  const seedMask = mgf1(maskedDb, 32);
  const maskedSeed = seed.map((b, i) => b ^ seedMask[i]);
  const em = Buffer.concat([Buffer.from([0]), maskedSeed, maskedDb]);
  return new Uint8Array(
    publicEncrypt(
      {
        key: Buffer.from(spki),
        format: 'der',
        type: 'spki',
        padding: constants.RSA_NO_PADDING,
      },
      em,
    ),
  );
}

function determinism(name: string, x25519Recipients: number): SealDeterminism {
  return {
    master: label(`${name} master`),
    nonce: label(`${name} nonce`).slice(0, 12),
    ephemeralIkm: Array.from({ length: x25519Recipients }, (_, i) =>
      label(`${name} ephemeral ${i}`),
    ),
    sealedAt: '2026-12-01T18:00:00.123Z',
    rsaOaepEncrypt: oaepWithSeed(name),
  };
}

const x25519Recipient = (k: X25519Key, org = k.org): SealRecipient => ({
  type: 'x25519',
  keyId: k.kid,
  publicKey: k.publicKey,
  organizationId: org,
});
const kmsRecipient = (org = rsaA.org, k = rsaA): SealRecipient => ({
  type: 'aws-kms-rsa',
  keyId: rsaKid(k),
  keyArn: k.keyArn,
  publicKeySpki: k.publicKeySpki,
  organizationId: org,
});
const trust = (name: string): TrustedKey => {
  const r = RSA_KEYS.find((k) => k.name === name);
  if (r) {
    return { kid: rsaKid(r), type: 'aws-kms-rsa', keyArn: r.keyArn };
  }
  const k = KEYS.find((x) => x.name === name);
  if (!k) throw new Error(`no key ${name}`);
  return { kid: k.kid, type: 'x25519' };
};
const nameOf = (kid: string) =>
  RSA_KEYS.find((k) => rsaKid(k) === kid)?.name ??
  KEYS.find((k) => k.kid === kid)?.name;

function serializeDeterminism(d: SealDeterminism) {
  return {
    master: hex(d.master),
    ...(d.nonce ? { nonce: hex(d.nonce) } : {}),
    ephemeralIkm: d.ephemeralIkm.map(hex),
    sealedAt: d.sealedAt,
  };
}

function serializeInput(input: SealInput) {
  return {
    kind: input.kind,
    record: input.record,
    keySets: input.keySets,
    recipients: input.recipients.map((r) => ({
      name: nameOf(r.keyId),
      org: r.organizationId,
    })),
    ...(input.plaintext
      ? { plaintext: new TextDecoder().decode(input.plaintext) }
      : {}),
    ...(input.committed
      ? { committed: new TextDecoder().decode(input.committed) }
      : {}),
  };
}

type Envelope = {
  version: number;
  header: string;
  recipients: Array<{ kid: string; enc?: string; ct: string }>;
  ciphertext?: string;
};

const parse = (text: string) => JSON.parse(text) as Envelope;
const withHeaderField = (env: Envelope, field: string, value: unknown) => {
  const header = JSON.parse(env.header) as Record<string, unknown>;
  header[field] = value;
  return { ...env, header: JSON.stringify(header) };
};
const withHeaderRecipient = (
  env: Envelope,
  index: number,
  change: (r: Record<string, unknown>) => Record<string, unknown>,
) => {
  const header = JSON.parse(env.header) as {
    recipients: Array<Record<string, unknown>>;
  };
  header.recipients[index] = change(header.recipients[index]);
  return { ...env, header: JSON.stringify(header) };
};

async function sealed(
  name: string,
  input: SealInput,
): Promise<{
  input: ReturnType<typeof serializeInput>;
  determinism: ReturnType<typeof serializeDeterminism>;
  envelope: string;
  envelopeSha256: string;
  commitment?: string;
  master: Uint8Array;
}> {
  const x = input.recipients.filter((r) => r.type === 'x25519').length;
  const det = determinism(name, x);
  // A commitment-key object has no payload, so no nonce.
  if (input.kind === 'commitment-key') det.nonce = undefined;
  const out = await sealArchiveV4(input, det);
  return {
    input: serializeInput(input),
    determinism: serializeDeterminism(det),
    envelope: out.envelope,
    envelopeSha256: out.envelopeSha256,
    ...(out.commitment ? { commitment: out.commitment } : {}),
    master: label(`${name} master`),
  };
}
const publicCase = (c: Awaited<ReturnType<typeof sealed>>) => {
  const { master: _master, ...rest } = c;
  return rest;
};

async function main() {
  // 1. A two-organization archive: org A's two keys and org B's one.
  const archive = await sealed('archive', {
    kind: 'archive',
    record: RECORD,
    keySets: [
      { org: ORG_A, version: 3 },
      { org: ORG_B, version: 1 },
    ],
    recipients: [keyA1, keyA2, keyB1].map((k) => x25519Recipient(k)),
    plaintext: utf8(PLAINTEXT),
    committed: utf8(PLAINTEXT),
  });

  // 2. A commitment-key object for an unarchived leg (org A only).
  const commitmentKey = await sealed('commitment-key', {
    kind: 'commitment-key',
    record: 'msg_1764612000000_kat0002',
    keySets: [{ org: ORG_A, version: 3 }],
    recipients: [keyA1, keyA2].map((k) => x25519Recipient(k)),
    committed: utf8(PROMPT),
  });

  // 3. An archive sealed to an AWS KMS key and a key file (org A).
  const kms = await sealed('kms', {
    kind: 'archive',
    record: 'msg_1764612000000_kat0004',
    keySets: [{ org: ORG_A, version: 4 }],
    recipients: [kmsRecipient(), x25519Recipient(keyA2)],
    plaintext: utf8(PLAINTEXT),
    committed: utf8(PLAINTEXT),
  });

  // 4. The kinds outside the archive, sealed like an archive, with no
  // record commitment: bound by kind, record and their envelope hash.
  const policyChecks = await sealed('policy-checks', {
    kind: 'policy-checks',
    record: LOG_ID,
    keySets: [{ org: ORG_A, version: 3 }],
    recipients: [kmsRecipient(), x25519Recipient(keyA1)],
    plaintext: utf8(CHECKS),
  });
  const a2aTask = await sealed('a2a-task', {
    kind: 'a2a-task',
    record: 'task_1764612000000_kat0005',
    keySets: [
      { org: ORG_A, version: 3 },
      { org: ORG_B, version: 1 },
    ],
    recipients: [keyA1, keyB1].map((k) => x25519Recipient(k)),
    plaintext: utf8(
      JSON.stringify({
        instruction: 'reconcile the invoices for November',
        result_payload: { matched: 41, unmatched: 2 },
      }),
    ),
  });
  const a2aMessage = await sealed('a2a-message', {
    kind: 'a2a-message',
    record: 'amsg_1764612000000_kat0006',
    keySets: [{ org: ORG_A, version: 3 }],
    recipients: [x25519Recipient(keyA1)],
    plaintext: utf8(
      JSON.stringify({ text: 'one more thing: use the EUR rate' }),
    ),
  });

  // An archive sealed to two KMS keys (the organization's key and the one
  // that replaces it, say), for the rule that a key its holder can't use
  // falls through to the next.
  const kmsTwo = await sealed('kms two keys', {
    kind: 'archive',
    record: 'msg_1764612000000_kat0007',
    keySets: [{ org: ORG_A, version: 5 }],
    recipients: [kmsRecipient(ORG_A, rsaA), kmsRecipient(ORG_A, rsaB)],
    plaintext: utf8(PLAINTEXT),
    committed: utf8(PLAINTEXT),
  });

  const env = parse(archive.envelope);
  const kmsEnv = parse(kms.envelope);
  const kmsTrusted = [trust(rsaA.name), trust(keyA2.name)];
  const openAs = (
    keyName: string,
    trusted: TrustedKey[] = [keyA1.name, keyA2.name, keyB1.name].map(trust),
    overrides: Record<string, unknown> = {},
  ) => ({
    key: keyName,
    options: {
      kind: 'archive',
      record: RECORD,
      organization: ORG_A,
      trusted,
      ...overrides,
    },
  });
  const openKmsAs = (
    keyName: string,
    overrides: Record<string, unknown> = {},
    trusted: TrustedKey[] = kmsTrusted,
  ) =>
    openAs(keyName, trusted, {
      record: 'msg_1764612000000_kat0004',
      ...overrides,
    });

  const flipLastByte = (b64text: string) => {
    const bytes = Buffer.from(b64text, 'base64');
    bytes[bytes.length - 1] ^= 0x01;
    return bytes.toString('base64');
  };

  // Envelopes built by hand from the same primitives, for the cases a correct
  // sealer never produces: a wrapped key the header doesn't commit to, and
  // a payload with invalid padding. Each is otherwise valid, so the opener
  // reaches the check under test.
  const { CipherSuite, DhkemX25519HkdfSha256, HkdfSha256, Aes256Gcm } =
    await import('@hpke/core');
  const hpke = new CipherSuite({
    kem: new DhkemX25519HkdfSha256(),
    kdf: new HkdfSha256(),
    aead: new Aes256Gcm(),
  });
  const handBuilt = async (opts: {
    name: string;
    committedMaster: Uint8Array;
    wrappedMaster: Uint8Array;
    payload: Uint8Array;
  }) => {
    const prk = extract(
      sha256,
      opts.committedMaster,
      utf8('spellguard-archive-v4'),
    );
    const keyCommitment = hex(expand(sha256, prk, utf8('key-commitment'), 32));
    const prkWrapped = extract(
      sha256,
      opts.wrappedMaster,
      utf8('spellguard-archive-v4'),
    );
    const aeadKey = expand(sha256, prkWrapped, utf8('aead-key'), 32);
    const nonce = label(`${opts.name} nonce`).slice(0, 12);
    const header = JSON.stringify({
      format: 'spellguard-archive-v4',
      kind: 'archive',
      suite: { kem: 32, kdf: 1, aead: 2 },
      record: RECORD,
      organizations: [ORG_A],
      recipients: [{ kid: keyA1.kid, org: ORG_A, type: 'x25519' }],
      keySets: [{ org: ORG_A, version: 3 }],
      nonce: b64(nonce),
      padding: 'padme-256',
      keyCommitment,
      commitment: 'hmac-sha256',
      sealedAt: '2026-12-01T18:00:00.123Z',
    });
    const ciphertext = gcm(aeadKey, nonce, utf8(header)).encrypt(opts.payload);
    const { enc, ct } = await hpke.seal(
      {
        recipientPublicKey: await hpke.kem.deserializePublicKey(
          keyA1.publicKey,
        ),
        info: utf8('spellguard-archive-v4 wrap'),
        ekm: label(`${opts.name} ephemeral`),
      },
      opts.wrappedMaster,
      utf8(header),
    );
    return JSON.stringify({
      version: 4,
      header,
      recipients: [
        {
          kid: keyA1.kid,
          enc: b64(new Uint8Array(enc)),
          ct: b64(new Uint8Array(ct)),
        },
      ],
      ciphertext: b64(ciphertext),
    });
  };

  // 256 bytes: the message, then 0x80, then zeros, as the sealer pads it.
  const padded = (body: Uint8Array) => {
    const out = new Uint8Array(256);
    out.set(body);
    out[body.length] = 0x80;
    return out;
  };

  // A sender that wraps one key but commits to another: the case the key
  // commitment exists for.
  const maliciousEnvelope = await handBuilt({
    name: 'malicious',
    committedMaster: label('malicious committed master'),
    wrappedMaster: label('malicious wrapped master'),
    payload: padded(utf8(PLAINTEXT.slice(0, 200))),
  });

  // Authentic and committed, but padded with a marker other than 0x80.
  const badPadding = await (async () => {
    const master = label('bad padding master');
    const payload = padded(utf8(PLAINTEXT.slice(0, 200)));
    payload[200] = 0x81;
    return handBuilt({
      name: 'bad padding',
      committedMaster: master,
      wrappedMaster: master,
      payload,
    });
  })();

  // The archive's header text with one field written twice, or with a
  // field's name in another case. Go's decoder would merge both into one
  // field, and JSON.parse keeps the last, so both openers must refuse them.
  const duplicateField = {
    ...env,
    header: env.header.replace(
      '"kind":"archive",',
      '"kind":"archive","kind":"commitment-key",',
    ),
  };
  const caseVariantField = {
    ...env,
    header: env.header.replace('"kind":"archive"', '"Kind":"archive"'),
  };

  const swappedWraps = {
    ...env,
    recipients: env.recipients.map((r, i, all) =>
      i === 0 ? { ...r, ct: all[1].ct, enc: all[1].enc } : r,
    ),
  };

  // KMS wraps of other plaintexts under the record's own master.
  const kmsMaster = kms.master;
  const kmsWrapOf = (plaintext: Uint8Array, seed: string) =>
    b64(oaepEncrypt(rsaA.publicKeySpki, plaintext, label(seed)));
  const withKmsWrap = (ct: string) => ({
    ...kmsEnv,
    recipients: kmsEnv.recipients.map((r) =>
      r.kid === rsaAKid ? { kid: r.kid, ct } : r,
    ),
  });
  const otherHeader = kmsEnv.header.replace(
    '"sealedAt":"2026-12-01T18:00:00.123Z"',
    '"sealedAt":"2026-12-01T18:00:00.999Z"',
  );
  // The header's KMS key ARN rewritten to another valid ARN: an opener that
  // trusts the rewritten ARN calls KMS with it, and the wrap's header hash
  // refuses the record.
  const OTHER_ARN =
    'arn:aws:kms:eu-west-1:444455556666:key/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const rewrittenArn = withHeaderRecipient(kmsEnv, 0, (r) => ({
    ...r,
    keyArn: OTHER_ARN,
  }));

  const pc = parse(policyChecks.envelope);
  const openKind = (
    c: Awaited<ReturnType<typeof sealed>>,
    keyName: string,
    trusted: string[],
    overrides: Record<string, unknown> = {},
  ) => ({
    key: keyName,
    options: {
      kind: c.input.kind,
      record: c.input.record,
      organization: ORG_A,
      trusted: trusted.map(trust),
      envelopeSha256: c.envelopeSha256,
      ...overrides,
    },
  });

  const negative = [
    {
      name: 'tampered ciphertext',
      envelope: JSON.stringify({
        ...env,
        ciphertext: flipLastByte(env.ciphertext as string),
      }),
      ...openAs(keyA1.name),
      code: 'decrypt_failed',
    },
    {
      name: 'tampered header (AAD) breaks the wrap',
      envelope: JSON.stringify(
        withHeaderField(env, 'sealedAt', '2026-12-01T18:00:00.124Z'),
      ),
      ...openAs(keyA1.name),
      code: 'unwrap_failed',
    },
    {
      name: 'wrap tampered',
      envelope: JSON.stringify({
        ...env,
        recipients: env.recipients.map((r, i) =>
          i === 0 ? { ...r, ct: flipLastByte(r.ct) } : r,
        ),
      }),
      ...openAs(keyA1.name),
      code: 'unwrap_failed',
    },
    {
      name: 'wraps swapped between recipients',
      envelope: JSON.stringify(swappedWraps),
      ...openAs(keyA1.name),
      code: 'unwrap_failed',
    },
    {
      name: 'wrong key: not a recipient',
      envelope: archive.envelope,
      ...openAs(
        outsider.name,
        [keyA1.name, keyA2.name, keyB1.name, outsider.name].map(trust),
      ),
      code: 'no_matching_key',
    },
    {
      name: 'unknown recipient: sealed to a key the caller does not trust',
      envelope: archive.envelope,
      ...openAs(keyA1.name, [keyA1.name, keyA2.name].map(trust)),
      code: 'untrusted_recipient',
    },
    {
      name: 'a wrap removed',
      envelope: JSON.stringify({
        ...env,
        recipients: env.recipients.slice(0, 2),
      }),
      ...openAs(keyA1.name),
      code: 'recipient_mismatch',
    },
    {
      name: 'opened as another record',
      envelope: archive.envelope,
      ...openAs(keyA1.name, undefined, { record: 'msg_other' }),
      code: 'wrong_record',
    },
    {
      name: 'opened for an organization it was not sealed for',
      envelope: archive.envelope,
      ...openAs(keyA1.name, undefined, {
        organization: '00000000-0000-4000-8000-00000000000c',
      }),
      code: 'wrong_organization',
    },
    {
      name: 'opened as the wrong kind',
      envelope: archive.envelope,
      ...openAs(keyA1.name, undefined, { kind: 'commitment-key' }),
      code: 'wrong_kind',
    },
    {
      name: 'unknown suite',
      envelope: JSON.stringify(
        withHeaderField(env, 'suite', { kem: 32, kdf: 1, aead: 1 }),
      ),
      ...openAs(keyA1.name),
      code: 'unsupported',
    },
    {
      name: 'unknown kind',
      envelope: JSON.stringify(withHeaderField(env, 'kind', 'transcript')),
      ...openAs(keyA1.name),
      code: 'unsupported',
    },
    {
      name: 'unknown envelope field',
      envelope: JSON.stringify({ ...env, kms: 'AQID' }),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      name: 'key commitment does not match the wrapped key',
      envelope: maliciousEnvelope,
      ...openAs(keyA1.name, [trust(keyA1.name)]),
      code: 'key_commitment_mismatch',
    },
    {
      name: 'invalid padding',
      envelope: badPadding,
      ...openAs(keyA1.name, [trust(keyA1.name)]),
      code: 'bad_padding',
    },
    {
      name: 'a header field written twice',
      envelope: JSON.stringify(duplicateField),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      name: 'a header field name in another case',
      envelope: JSON.stringify(caseVariantField),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      name: 'key sets that disagree with the organizations',
      envelope: JSON.stringify(
        withHeaderField(env, 'keySets', [{ org: ORG_A, version: 3 }]),
      ),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      // JSON.parse reads 3.0 as 3; Go reads it as a float. Both refuse it.
      name: 'a number written with a fraction',
      envelope: JSON.stringify({
        ...env,
        header: env.header.replace(/"version":(\d+)\}/, '"version":$1.0}'),
      }),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      // Go's decoder reads a null field as absent; the format has no nulls.
      name: 'a null field on a commitment-key object',
      envelope: JSON.stringify({
        ...parse(commitmentKey.envelope),
        header: parse(commitmentKey.envelope).header.replace(
          '"keyCommitment"',
          '"nonce":null,"keyCommitment"',
        ),
      }),
      ...openAs(keyA1.name, [keyA1.name, keyA2.name].map(trust), {
        kind: 'commitment-key',
        record: 'msg_1764612000000_kat0002',
      }),
      code: 'malformed',
    },
    {
      // Every wrap decodes, not only the one opened: another recipient's
      // `enc` one byte short is refused by both openers.
      name: "another recipient's wrap does not decode",
      envelope: JSON.stringify({
        ...env,
        recipients: env.recipients.map((r, i) =>
          i === env.recipients.length - 1
            ? {
                ...r,
                enc: Buffer.from(r.enc as string, 'base64')
                  .subarray(0, 31)
                  .toString('base64'),
              }
            : r,
        ),
      }),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      name: 'an archive without padding',
      envelope: JSON.stringify(withHeaderField(env, 'padding', 'none')),
      ...openAs(keyA1.name),
      code: 'unsupported',
    },
    {
      name: 'no fallback: a v3 envelope',
      envelope: JSON.stringify({
        version: 3,
        kmsKeyId: 'arn:aws:kms:us-west-2:000000000000:key/kat',
        nonce: b64(label('v3 nonce').slice(0, 12)),
        ciphertext: b64(label('v3 ciphertext')),
        wrappedDEK: {
          kms: b64(label('v3 kms')),
          management: b64(label('v3 mgmt')),
        },
      }),
      ...openAs(keyA1.name),
      code: 'not_sealed',
    },
    {
      name: 'no fallback: a v2 envelope',
      envelope: Buffer.concat([
        Buffer.from([0x02]),
        Buffer.from(label('v2 body')),
      ]).toString('base64'),
      ...openAs(keyA1.name),
      code: 'not_sealed',
    },

    // ── Typed recipients ──
    {
      name: 'unknown recipient type',
      envelope: JSON.stringify(
        withHeaderRecipient(env, 0, (r) => ({ ...r, type: 'gcp-kms-rsa' })),
      ),
      ...openAs(keyA1.name),
      code: 'unsupported',
    },
    {
      name: 'a recipient without a type',
      envelope: JSON.stringify(
        withHeaderRecipient(env, 0, ({ type: _type, ...r }) => r),
      ),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      name: 'a keyArn on an x25519 recipient',
      envelope: JSON.stringify(
        withHeaderRecipient(env, 0, (r) => ({ ...r, keyArn: rsaA.keyArn })),
      ),
      ...openAs(keyA1.name),
      code: 'malformed',
    },
    {
      name: 'a KMS recipient without its keyArn',
      envelope: JSON.stringify(
        withHeaderRecipient(kmsEnv, 0, ({ keyArn: _arn, ...r }) => r),
      ),
      ...openKmsAs(rsaA.name),
      code: 'malformed',
    },
    {
      name: 'a KMS recipient naming a key alias',
      envelope: JSON.stringify(
        withHeaderRecipient(kmsEnv, 0, (r) => ({
          ...r,
          keyArn: 'arn:aws:kms:us-east-1:111122223333:alias/spellguard-archive',
        })),
      ),
      ...openKmsAs(rsaA.name),
      code: 'malformed',
    },
    {
      name: 'a KMS recipient naming a bare key id',
      envelope: JSON.stringify(
        withHeaderRecipient(kmsEnv, 0, (r) => ({
          ...r,
          keyArn: '1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9',
        })),
      ),
      ...openKmsAs(rsaA.name),
      code: 'malformed',
    },
    {
      name: 'an enc on a KMS recipient',
      envelope: JSON.stringify({
        ...kmsEnv,
        recipients: kmsEnv.recipients.map((r) =>
          r.kid === rsaAKid
            ? { kid: r.kid, enc: b64(label('enc')), ct: r.ct }
            : r,
        ),
      }),
      ...openKmsAs(rsaA.name),
      code: 'malformed',
    },
    {
      name: 'an x25519-shaped wrap for a KMS recipient',
      envelope: JSON.stringify({
        ...kmsEnv,
        recipients: kmsEnv.recipients.map((r, _i, all) =>
          r.kid === rsaAKid
            ? { kid: r.kid, enc: all[1].enc, ct: all[1].ct }
            : r,
        ),
      }),
      ...openKmsAs(rsaA.name),
      code: 'malformed',
    },
    {
      name: 'a KMS-shaped wrap for an x25519 recipient',
      envelope: JSON.stringify({
        ...kmsEnv,
        recipients: kmsEnv.recipients.map((r, _i, all) =>
          r.kid === keyA2.kid ? { kid: r.kid, ct: all[0].ct } : r,
        ),
      }),
      ...openKmsAs(keyA2.name),
      code: 'malformed',
    },
    {
      name: 'a KMS recipient trusted under another ARN',
      envelope: kms.envelope,
      ...openKmsAs(rsaA.name, {}, [
        { kid: rsaAKid, type: 'aws-kms-rsa', keyArn: OTHER_ARN },
        trust(keyA2.name),
      ]),
      code: 'untrusted_recipient',
    },
    {
      name: 'a KMS recipient trusted as an x25519 key',
      envelope: kms.envelope,
      ...openKmsAs(keyA2.name, {}, [
        { kid: rsaAKid, type: 'x25519' },
        trust(keyA2.name),
      ]),
      code: 'untrusted_recipient',
    },
    {
      name: 'a KMS unwrap of only the master (32 bytes)',
      envelope: JSON.stringify(
        withKmsWrap(kmsWrapOf(kmsMaster, 'short wrap seed')),
      ),
      ...openKmsAs(rsaA.name),
      code: 'unwrap_failed',
    },
    {
      name: 'a KMS unwrap of 65 bytes',
      envelope: JSON.stringify(
        withKmsWrap(
          kmsWrapOf(
            Buffer.concat([
              kmsMaster,
              sha256(utf8(kmsEnv.header)),
              Buffer.from([0]),
            ]),
            'long wrap seed',
          ),
        ),
      ),
      ...openKmsAs(rsaA.name),
      code: 'unwrap_failed',
    },
    {
      name: 'a KMS wrap made for another header',
      envelope: JSON.stringify(
        withKmsWrap(
          kmsWrapOf(
            Buffer.concat([kmsMaster, sha256(utf8(otherHeader))]),
            'moved wrap seed',
          ),
        ),
      ),
      ...openKmsAs(rsaA.name),
      code: 'wrap_header_mismatch',
    },
    {
      name: "a KMS recipient's ARN rewritten in the header",
      envelope: JSON.stringify(rewrittenArn),
      ...openKmsAs(rsaA.name, {}, [
        { kid: rsaAKid, type: 'aws-kms-rsa', keyArn: OTHER_ARN },
        trust(keyA2.name),
      ]),
      keyArn: OTHER_ARN,
      code: 'wrap_header_mismatch',
    },
    {
      name: 'a KMS wrap that does not decrypt',
      envelope: JSON.stringify(
        withKmsWrap(flipLastByte(kmsEnv.recipients[0].ct)),
      ),
      ...openKmsAs(rsaA.name),
      code: 'unwrap_failed',
    },

    // ── Several KMS keys: a holder that fails falls through; a wrong
    // answer doesn't ──
    ...(() => {
      const twoEnv = parse(kmsTwo.envelope);
      const withFirstWrap = (ct: Uint8Array) =>
        JSON.stringify({
          ...twoEnv,
          recipients: twoEnv.recipients.map((r) =>
            r.kid === rsaAKid ? { kid: r.kid, ct: b64(ct) } : r,
          ),
        });
      const withBothWraps = (a: Uint8Array, b: Uint8Array) =>
        JSON.stringify({
          ...twoEnv,
          recipients: twoEnv.recipients.map((r) => ({
            kid: r.kid,
            ct: b64(r.kid === rsaAKid ? a : b),
          })),
        });
      const headerHash = sha256(utf8(twoEnv.header));
      const otherHeaderHash = sha256(
        utf8(twoEnv.header.replace('.123Z"', '.999Z"')),
      );
      const wrapA = (m: Uint8Array, seed: string) =>
        oaepEncrypt(rsaA.publicKeySpki, m, label(seed));
      const wrapB = (m: Uint8Array, seed: string) =>
        oaepEncrypt(rsaB.publicKeySpki, m, label(seed));
      const open = (keys: Array<{ name: string; unwrap?: 'fails' }>) => ({
        key: keys[0].name,
        keys,
        options: {
          kind: 'archive',
          record: kmsTwo.input.record,
          organization: ORG_A,
          trusted: [trust(rsaA.name), trust(rsaB.name)],
        },
      });
      const both = [{ name: rsaA.name }, { name: rsaB.name }];
      return [
        {
          name: 'two KMS keys: the first answers for another header (final)',
          envelope: withFirstWrap(
            wrapA(
              Buffer.concat([kmsTwo.master, otherHeaderHash]),
              'two keys moved',
            ),
          ),
          ...open(both),
          code: 'wrap_header_mismatch',
        },
        {
          name: 'two KMS keys: the first answers with the master alone (final)',
          envelope: withFirstWrap(wrapA(kmsTwo.master, 'two keys short')),
          ...open(both),
          code: 'unwrap_failed',
        },
        {
          name: 'two KMS keys: the first wrap holds another master (final)',
          envelope: withFirstWrap(
            wrapA(
              Buffer.concat([label('two keys other master'), headerHash]),
              'two keys other',
            ),
          ),
          ...open(both),
          code: 'key_commitment_mismatch',
        },
        {
          // The first key's holder refuses the wrap as not made for its key
          // (KMS's InvalidCiphertextException): a wrong answer, final, though
          // the second key would open the record.
          name: 'two KMS keys: the first wrap was made for another key (final)',
          envelope: withFirstWrap(
            wrapB(
              Buffer.concat([kmsTwo.master, headerHash]),
              'two keys misdirected',
            ),
          ),
          ...open(both),
          code: 'unwrap_failed',
        },
        {
          name: 'two KMS keys: neither holder can unwrap',
          envelope: kmsTwo.envelope,
          ...open([
            { name: rsaA.name, unwrap: 'fails' },
            { name: rsaB.name, unwrap: 'fails' },
          ]),
          code: 'unwrap_failed',
        },
        {
          name: 'two KMS keys: the first holder fails, the second answers for another header (final)',
          envelope: withBothWraps(
            wrapA(Buffer.concat([kmsTwo.master, headerHash]), 'two keys a'),
            wrapB(
              Buffer.concat([kmsTwo.master, otherHeaderHash]),
              'two keys b moved',
            ),
          ),
          ...open([{ name: rsaA.name, unwrap: 'fails' }, { name: rsaB.name }]),
          code: 'wrap_header_mismatch',
        },
      ];
    })(),

    // ── Strict parsing, each rule on its own ──
    ...(() => {
      const ALPHABET =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      const ct = env.ciphertext as string;
      const enc0 = env.recipients[0].enc as string;
      if (!ct.endsWith('=') || ct.endsWith('==') || !enc0.endsWith('=')) {
        throw new Error('the padding cases expect one = on each');
      }
      const trailingBits = (b64text: string) => {
        const at = b64text.indexOf('=') - 1;
        const idx = ALPHABET.indexOf(b64text[at]);
        return `${b64text.slice(0, at)}${ALPHABET[idx | 1]}${b64text.slice(at + 1)}`;
      };
      const fakeKid = (i: number) => (0xa0 + i).toString(16).repeat(32);
      const archiveHeaderText = env.header;
      const headerWith = (from: string, to: string) => {
        if (!archiveHeaderText.includes(from)) throw new Error(from);
        return JSON.stringify({
          ...env,
          header: archiveHeaderText.replace(from, to),
        });
      };
      const envelopeWith = (from: string, to: string) => {
        const text = archive.envelope;
        if (!text.includes(from)) throw new Error(from);
        return text.replace(from, to);
      };
      const firstKeySet = '"version":3}';
      return [
        {
          name: 'a ciphertext with a line break inside its base64',
          envelope: JSON.stringify({
            ...env,
            ciphertext: `${ct.slice(0, 40)}\n${ct.slice(40)}`,
          }),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'an unpadded ciphertext',
          envelope: JSON.stringify({ ...env, ciphertext: ct.slice(0, -1) }),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          // Go's decoder would read it, Strict or not; only the
          // re-encoding comparison refuses it there.
          name: 'a wrap enc with a line break inside its base64',
          envelope: JSON.stringify({
            ...env,
            recipients: env.recipients.map((r, i) =>
              i === 0
                ? { ...r, enc: `${enc0.slice(0, 20)}\n${enc0.slice(20)}` }
                : r,
            ),
          }),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a wrap enc with non-zero trailing bits',
          envelope: JSON.stringify({
            ...env,
            recipients: env.recipients.map((r, i) =>
              i === 0 ? { ...r, enc: trailingBits(enc0) } : r,
            ),
          }),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'an unpadded wrap enc',
          envelope: JSON.stringify({
            ...env,
            recipients: env.recipients.map((r, i) =>
              i === 0 ? { ...r, enc: enc0.slice(0, -1) } : r,
            ),
          }),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'seventeen wraps',
          envelope: JSON.stringify({
            ...env,
            recipients: [
              ...env.recipients,
              ...Array.from({ length: 14 }, (_, i) => ({
                ...env.recipients[0],
                kid: fakeKid(i),
              })),
            ],
          }),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'seventeen header recipients',
          envelope: JSON.stringify(
            withHeaderField(env, 'recipients', [
              ...(JSON.parse(archiveHeaderText) as { recipients: unknown[] })
                .recipients,
              ...Array.from({ length: 14 }, (_, i) => ({
                kid: fakeKid(i),
                org: ORG_A,
                type: 'x25519',
              })),
            ]),
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a key id listed twice in the header',
          envelope: JSON.stringify(
            withHeaderRecipient(env, 1, (r) => ({ ...r, kid: keyA1.kid })),
          ),
          ...openAs(keyA1.name),
          code: 'recipient_mismatch',
        },
        {
          name: 'a wrap given twice',
          envelope: JSON.stringify({
            ...env,
            recipients: env.recipients.map((r, i, all) =>
              i === 1 ? all[0] : r,
            ),
          }),
          ...openAs(keyA1.name),
          code: 'recipient_mismatch',
        },
        {
          name: 'an extra wrap for a key the header does not list',
          envelope: JSON.stringify({
            ...env,
            recipients: [
              ...env.recipients,
              { ...env.recipients[0], kid: outsider.kid },
            ],
          }),
          ...openAs(keyA1.name),
          code: 'recipient_mismatch',
        },
        {
          name: 'a key-set version in exponent form',
          envelope: headerWith(firstKeySet, '"version":3e0}'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a negative key-set version',
          envelope: headerWith(firstKeySet, '"version":-3}'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a key-set version above 2^53 - 1',
          envelope: headerWith(firstKeySet, '"version":9007199254740992}'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          // A v4 envelope by its version member, written in a form the
          // format doesn't allow.
          name: 'the envelope version in exponent form',
          envelope: envelopeWith('{"version":4,', '{"version":4e0,'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'the envelope version written 4.0',
          envelope: envelopeWith('{"version":4,', '{"version":4.0,'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          // No member named exactly "version": not a sealed record at all.
          name: 'a "Version" member instead of "version"',
          envelope: envelopeWith('{"version":4,', '{"Version":4,'),
          ...openAs(keyA1.name),
          code: 'not_sealed',
        },
        {
          name: 'the envelope header field written twice',
          envelope: envelopeWith(
            '"recipients":[',
            `"header":${JSON.stringify(archiveHeaderText)},"recipients":[`,
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'an envelope field name in another case',
          envelope: envelopeWith('"ciphertext":', '"Ciphertext":'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a suite field written twice',
          envelope: headerWith(
            '"suite":{"kem":32,',
            '"suite":{"kem":32,"kem":32,',
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          // TypeScript once read this as an unsupported suite.
          name: 'a suite field name in another case',
          envelope: headerWith('"suite":{"kem":32,', '"suite":{"KEM":32,'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a header recipient field written twice',
          envelope: headerWith(
            '"type":"x25519"}',
            '"type":"x25519","type":"x25519"}',
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a header recipient field name in another case',
          envelope: JSON.stringify(
            withHeaderRecipient(env, 0, (r) => ({
              kid: r.kid,
              Org: r.org,
              type: r.type,
            })),
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          // Every name and type is checked before any value, so this is
          // malformed rather than an unsupported format.
          name: 'an unknown format and a misnamed recipient field',
          envelope: JSON.stringify(
            withHeaderRecipient(
              withHeaderField(env, 'format', 'spellguard-archive-v9'),
              0,
              (r) => ({ kid: r.kid, Org: r.org, type: r.type }),
            ),
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a key-set field written twice',
          envelope: headerWith(firstKeySet, '"version":3,"version":3}'),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a key-set field name in another case',
          envelope: JSON.stringify(
            withHeaderField(env, 'keySets', [
              { Org: ORG_A, version: 3 },
              { org: ORG_B, version: 1 },
            ]),
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a wrap field written twice',
          envelope: envelopeWith(
            `{"kid":"${env.recipients[0].kid}",`,
            `{"kid":"${env.recipients[0].kid}","kid":"${env.recipients[0].kid}",`,
          ),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          name: 'a wrap field name in another case',
          envelope: JSON.stringify({
            ...env,
            recipients: env.recipients.map((r, i) =>
              i === 0 ? { kid: r.kid, enc: r.enc, CT: r.ct } : r,
            ),
          }),
          ...openAs(keyA1.name),
          code: 'malformed',
        },
        {
          // The payload is decoded when the envelope is read, so this is
          // malformed before the trust check, and before any KMS call.
          name: 'a malformed ciphertext, opened by a caller that trusts one key',
          envelope: JSON.stringify({ ...env, ciphertext: ct.slice(0, -1) }),
          ...openAs(keyA1.name, [trust(keyA1.name)]),
          code: 'malformed',
        },
      ];
    })(),

    // ── The kinds outside the archive ──
    {
      name: 'a policy-checks object opened as an archive',
      envelope: policyChecks.envelope,
      ...openKind(policyChecks, keyA1.name, [rsaA.name, keyA1.name], {
        kind: 'archive',
      }),
      code: 'wrong_kind',
    },
    {
      name: 'a policy-checks object opened for another row',
      envelope: policyChecks.envelope,
      ...openKind(policyChecks, keyA1.name, [rsaA.name, keyA1.name], {
        record: '6c1e2f3a-0000-4000-8000-000000000099',
      }),
      code: 'wrong_record',
    },
    {
      name: 'a policy-checks object that is not the one stored',
      envelope: JSON.stringify(
        withHeaderField(pc, 'sealedAt', '2026-12-01T18:00:00.124Z'),
      ),
      ...openKind(policyChecks, keyA1.name, [rsaA.name, keyA1.name]),
      code: 'envelope_mismatch',
    },
    {
      name: 'a policy-checks object without its ciphertext',
      envelope: JSON.stringify({ ...pc, ciphertext: undefined }),
      ...openKind(policyChecks, keyA1.name, [rsaA.name, keyA1.name], {
        envelopeSha256: sha256Hex(
          JSON.stringify({ ...pc, ciphertext: undefined }),
        ),
      }),
      code: 'malformed',
    },
    {
      name: 'an a2a-task object opened as an a2a-message',
      envelope: a2aTask.envelope,
      options: {
        ...openKind(a2aTask, keyA1.name, [keyA1.name, keyB1.name]).options,
        kind: 'a2a-message',
      },
      key: keyA1.name,
      code: 'wrong_kind',
    },
    {
      name: 'an a2a-message object opened as another message',
      envelope: a2aMessage.envelope,
      ...openKind(a2aMessage, keyA1.name, [keyA1.name], {
        record: 'amsg_1764612000000_other',
      }),
      code: 'wrong_record',
    },
    {
      name: 'an a2a-message object opened as an archive',
      envelope: a2aMessage.envelope,
      ...openKind(a2aMessage, keyA1.name, [keyA1.name], { kind: 'archive' }),
      code: 'wrong_kind',
    },
  ];

  // 5. Disclosures. An archive sealed for org A alone, its master re-wrapped
  // to the test support key by @spellguard/sealed-archive's
  // buildDisclosureWrap, bound to the row by the framed AAD.
  const disclosable = await sealed('disclosable', {
    kind: 'archive',
    record: 'msg_1764612000000_kat0003',
    keySets: [{ org: ORG_A, version: 3 }],
    recipients: [keyA1, keyA2].map((k) => x25519Recipient(k)),
    plaintext: utf8(PLAINTEXT),
    committed: utf8(PLAINTEXT),
  });
  const disclosureFields = {
    organizationId: ORG_A,
    logId: LOG_ID,
    disclosureId: '2d6f0b1e-0000-4000-8000-000000000002',
    supportKeyId: support.kid,
    expiresAt: '2027-01-01T00:00:00.000Z',
  };
  const x25519Keys = [keyA1, keyA2].map((k) => ({
    type: 'x25519' as const,
    keyId: k.kid,
    privateKey: k.privateKey,
  }));
  const { createLocalRsaUnwrapper } = await import(
    '../../../sealed-archive/src'
  );
  const kmsKey = {
    type: 'aws-kms-rsa' as const,
    keyId: rsaAKid,
    keyArn: rsaA.keyArn,
    unwrap: await createLocalRsaUnwrapper(rsaA.privateKeyPkcs8, rsaA.keyArn),
  };
  const snake = (d: {
    organizationId: string;
    logId: string;
    disclosureId: string;
    envelopeSha256: string;
    ownerKeyId: string;
    supportKeyId: string;
    expiresAt: string;
    checksEnvelopeSha256?: string;
  }) => ({
    organization_id: d.organizationId,
    log_id: d.logId,
    disclosure_id: d.disclosureId,
    envelope_sha256: d.envelopeSha256,
    owner_key_id: d.ownerKeyId,
    support_key_id: d.supportKeyId,
    expires_at: d.expiresAt,
    ...(d.checksEnvelopeSha256
      ? { checks_envelope_sha256: d.checksEnvelopeSha256 }
      : {}),
  });
  const recordOnly = await buildDisclosureWrap(
    {
      envelope: disclosable.envelope,
      keys: x25519Keys,
      options: {
        kind: 'archive',
        record: disclosable.input.record,
        organizationId: ORG_A,
        trusted: [keyA1.name, keyA2.name].map(trust),
      },
      supportPublicKey: support.publicKey,
      disclosure: disclosureFields,
    },
    { ekm: label('disclosure ephemeral'), allowPublishedSupportKey: true },
  );

  // The same record disclosed by an owner whose key is the KMS key: the
  // master comes from the KMS unwrap.
  const kmsDisclosure = await buildDisclosureWrap(
    {
      envelope: kms.envelope,
      keys: [kmsKey],
      options: {
        kind: 'archive',
        record: kms.input.record,
        organizationId: ORG_A,
        trusted: kmsTrusted,
      },
      supportPublicKey: support.publicKey,
      disclosure: {
        ...disclosureFields,
        disclosureId: '2d6f0b1e-0000-4000-8000-000000000004',
      },
    },
    {
      ekm: label('kms disclosure ephemeral'),
      allowPublishedSupportKey: true,
    },
  );

  // A record and its row's policy checks, disclosed together.
  const rowChecks = await sealed('row checks', {
    kind: 'policy-checks',
    record: LOG_ID,
    keySets: [{ org: ORG_A, version: 3 }],
    recipients: [keyA1, keyA2].map((k) => x25519Recipient(k)),
    plaintext: utf8(CHECKS),
  });
  const otherRowChecks = await sealed('other row checks', {
    kind: 'policy-checks',
    record: LOG_ID,
    keySets: [{ org: ORG_A, version: 3 }],
    recipients: [keyA1, keyA2].map((k) => x25519Recipient(k)),
    plaintext: utf8('[]'),
  });
  const withChecks = await buildDisclosureWrap(
    {
      envelope: disclosable.envelope,
      keys: x25519Keys,
      options: {
        kind: 'archive',
        record: disclosable.input.record,
        organizationId: ORG_A,
        trusted: [keyA1.name, keyA2.name].map(trust),
      },
      checks: {
        envelope: rowChecks.envelope,
        record: LOG_ID,
        envelopeSha256: rowChecks.envelopeSha256,
      },
      supportPublicKey: support.publicKey,
      disclosure: {
        ...disclosureFields,
        disclosureId: '2d6f0b1e-0000-4000-8000-000000000005',
      },
    },
    {
      ekm: label('checks disclosure ephemeral'),
      checksEkm: label('checks ephemeral'),
      allowPublishedSupportKey: true,
    },
  );
  if (!withChecks.checksWrap) throw new Error('no checks wrap');
  const withChecksD = snake(withChecks.disclosure);
  const disclosureNegative = [
    {
      name: 'the checks wrap moved to another policy-checks object',
      disclosure: {
        ...withChecksD,
        checks_envelope_sha256: otherRowChecks.envelopeSha256,
      },
      checks: {
        envelope: otherRowChecks.envelope,
        wrap: withChecks.checksWrap,
      },
      code: 'unwrap_failed',
    },
    {
      name: 'the record wrap used as the checks wrap',
      disclosure: withChecksD,
      checks: { envelope: rowChecks.envelope, wrap: withChecks.wrap },
      code: 'unwrap_failed',
    },
    {
      name: 'a checks object that is not a policy-checks object',
      disclosure: {
        ...withChecksD,
        checks_envelope_sha256: disclosable.envelopeSha256,
      },
      checks: { envelope: disclosable.envelope, wrap: withChecks.checksWrap },
      code: 'wrong_kind',
    },
    {
      name: 'a checks object other than the one disclosed',
      disclosure: withChecksD,
      checks: {
        envelope: otherRowChecks.envelope,
        wrap: withChecks.checksWrap,
      },
      code: 'envelope_mismatch',
    },
    {
      name: 'a checks wrap with no checks object',
      disclosure: withChecksD,
      checks: { wrap: withChecks.checksWrap },
      code: 'checks_missing',
    },
    {
      name: 'a disclosure that covers checks opened without them',
      disclosure: withChecksD,
      code: 'checks_missing',
    },
    {
      name: 'checks given for a record-only disclosure',
      disclosure: snake(recordOnly.disclosure),
      wrap: recordOnly.wrap,
      checks: { envelope: rowChecks.envelope, wrap: withChecks.checksWrap },
      code: 'disclosure_malformed',
    },
  ].map((n) => ({
    wrap: withChecks.wrap,
    ...n,
    checks: n.checks ? { record: LOG_ID, ...n.checks } : undefined,
  }));

  // 6. Sealed archives for the replay scenarios (../generate.mjs): records
  // of the scenarios' stream organization, sealed to its laptop key (r11,
  // r12), to its offline backup key alone (r13), and to the laptop key plus
  // a key the replay isn't given (r11, the untrusted variant); r12 also
  // sealed for the stream organization and org B together, and for org B
  // alone; r13 also sealed to the KMS key alone, for a replay through an
  // unwrap command.
  const REPLAY_ORG = '00000000-0000-4000-8000-0000000000b0';
  const replayRecord = async (
    name: string,
    record: string,
    recipients: SealRecipient[],
    orgs: string[] = [REPLAY_ORG],
  ) => {
    const plaintext = utf8(
      JSON.stringify({
        sender: 'agent-a',
        recipient: 'agent-b',
        content: `replay ${name}`,
        timestamp: '2026-11-10T00:00:00.000Z',
        direction: 'outbound',
        attestationLevel: 'bilateral',
      }),
    );
    const c = await sealed(`replay ${name}`, {
      kind: 'archive',
      record,
      keySets: orgs.map((org) => ({ org, version: 1 })),
      recipients,
      plaintext,
      committed: plaintext,
    });
    return { record, envelope: c.envelope, commitment: c.commitment };
  };
  // The log id of the replay scenarios' record 11 (generate.mjs's
  // recordId(11)), which a policy-checks object's `record` names.
  const REPLAY_R11 = '00000000-0000-4000-8000-00000000100b';
  const replayChecks = async (
    name: string,
    record: string,
    recipients: SealRecipient[],
    orgs: string[] = [REPLAY_ORG],
  ) => {
    const c = await sealed(`replay checks ${name}`, {
      kind: 'policy-checks',
      record,
      keySets: orgs.map((org) => ({ org, version: 1 })),
      recipients,
      plaintext: utf8(
        JSON.stringify([
          {
            policyId: 'pii-email',
            decision: 'redact',
            message: `replay checks ${name}`,
          },
        ]),
      ),
    });
    return {
      record,
      envelope: c.envelope,
      envelopeSha256: c.envelopeSha256,
    };
  };
  const replay = {
    organization: REPLAY_ORG,
    records: {
      r11: await replayRecord('r11', 'message-11', [
        x25519Recipient(keyA1, REPLAY_ORG),
      ]),
      r12: await replayRecord('r12', 'message-12', [
        x25519Recipient(keyA1, REPLAY_ORG),
      ]),
      r13: await replayRecord('r13', 'message-13', [
        x25519Recipient(keyA2, REPLAY_ORG),
      ]),
      r11_untrusted: await replayRecord('r11 untrusted', 'message-11', [
        x25519Recipient(keyA1, REPLAY_ORG),
        x25519Recipient(outsider, REPLAY_ORG),
      ]),
      r12_two_orgs: await replayRecord(
        'r12 two organizations',
        'message-12',
        [x25519Recipient(keyA1, REPLAY_ORG), x25519Recipient(keyB1, ORG_B)],
        [REPLAY_ORG, ORG_B],
      ),
      r12_other_org: await replayRecord(
        'r12 other organization',
        'message-12',
        [x25519Recipient(keyA1, ORG_B)],
        [ORG_B],
      ),
      r13_kms: await replayRecord('r13 kms', 'message-13', [
        kmsRecipient(REPLAY_ORG),
      ]),
      r13_kms_two: await replayRecord('r13 kms two keys', 'message-13', [
        kmsRecipient(REPLAY_ORG, rsaA),
        kmsRecipient(REPLAY_ORG, rsaB),
      ]),
    },
    checks: {
      // r11's row (generate.mjs's recordId(11)) has sealed policy checks:
      // to the laptop key, to the KMS key alone, and for the stream
      // organization and org B together (refused: a row's checks are sealed
      // for its own organization alone).
      r11: await replayChecks('r11', REPLAY_R11, [
        x25519Recipient(keyA1, REPLAY_ORG),
      ]),
      r11_kms: await replayChecks('r11 kms', REPLAY_R11, [
        kmsRecipient(REPLAY_ORG),
      ]),
      r11_two_orgs: await replayChecks(
        'r11 two organizations',
        REPLAY_R11,
        [x25519Recipient(keyA1, REPLAY_ORG), x25519Recipient(keyB1, ORG_B)],
        [REPLAY_ORG, ORG_B],
      ),
    },
  };

  // 7. RSA public key checks, as Management and the Verifier run them on a
  // KMS key's `GetPublicKey` answer.
  const spkiParts = (spki: Uint8Array) => {
    const pub = createPublicKey({
      key: Buffer.from(spki),
      format: 'der',
      type: 'spki',
    }).export({ format: 'jwk' }) as { n: string; e: string };
    const big = (s: string) =>
      BigInt(`0x${Buffer.from(s, 'base64url').toString('hex')}`);
    return { n: big(pub.n), e: big(pub.e) };
  };
  const UNPUBLISHED_SPKI = fromB64(
    'MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAmoZYL16DT1gsk0Sqqk6Yh+D+yIqBjqirAgfD1LUsi7XTdya5OACcH/Rg9Fx+Tq+jfir6uRo6ZPV+b4q336zPFhm7Op326UxaJANLlHb4Mbm7dEhKPMksqS4zxAfW7km8O6b4aFPdc52r8upjjaBwuGceJwGxrlrQvi2MqJDusmi2uFFwDhNhp5ptFeYLj2vnUWHLAu64gV34vyqZKwJ1O7sVxXdheRo4UYxr9pmJdvhL8ULNJkGXBpLJGxmRjOWg1yOS3erq0HOR9MO1ccO0Ev3GrmKm51nAi3CDv42t+bfLTYPUcpvWFHNMXhJTJyQektNe4Mf9uarsUmDrZFykD4lKmHBSFFvnvm5v/AY7b6R9/BkbOhQkvmTZbS4G6MtQ7yqoMl4mjliagnAt5C7DM5U+P9TayuhqxtVLOl8yK1XZv0vWGipsNkQ2NNMczz+MMU+gWl5IOvs4t65tZd2BNta47ksAt85wHR58nQfdwDzs0/nICw9ROxJE2q+o1ZNG+YBTkbEtIWJ05HJJYKJ56ZIs2V7U73UdnggWD0m6ByrzQ+quNjIiDcGZ9MOkkTQHj76IJBsIWOi7qltvSlYIE4Esn2tgQbSWC/EeGFR1h8uVfwOUWO3SnZOaz9S4kilPsb12FVoR43pYxMxN1CvZxCvxhi1s/+3mNb05mnzMVl0CAwEAAQ==',
  );
  const { n } = spkiParts(UNPUBLISHED_SPKI);
  if (b64(encodeRsaSpki(n, 65537n)) !== b64(UNPUBLISHED_SPKI)) {
    throw new Error('the canonical encoder disagrees with OpenSSL');
  }
  // Hand-made DER for the non-canonical encodings of the same key.
  const tlv = (tag: number, content: Uint8Array, longForm = false) => {
    const len = content.length;
    let lenBytes: number[];
    if (!longForm && len < 0x80) lenBytes = [len];
    else {
      const bytes: number[] = [];
      for (let v = len; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
      lenBytes = [0x80 | bytes.length, ...bytes];
    }
    return Buffer.concat([Buffer.from([tag, ...lenBytes]), content]);
  };
  const int = (v: bigint, extraZero = false) => {
    let h = v.toString(16);
    if (h.length % 2) h = `0${h}`;
    let bytes = Buffer.from(h, 'hex');
    if (bytes[0] & 0x80 || extraZero)
      bytes = Buffer.concat([Buffer.from([0]), bytes]);
    return tlv(0x02, bytes);
  };
  const OID_RSA = Buffer.from('06092a864886f70d010101', 'hex');
  const spki = (opts: {
    n?: bigint;
    e?: bigint;
    params?: boolean;
    longAlg?: boolean;
    zeroE?: boolean;
    unused?: number;
    oid?: Buffer;
    rawN?: Buffer;
  }) => {
    const alg = tlv(
      0x30,
      Buffer.concat([
        opts.oid ?? OID_RSA,
        ...(opts.params === false ? [] : [Buffer.from([0x05, 0x00])]),
      ]),
      opts.longAlg,
    );
    const key = tlv(
      0x30,
      Buffer.concat([
        opts.rawN ?? int(opts.n ?? n),
        int(opts.e ?? 65537n, opts.zeroE),
      ]),
    );
    return new Uint8Array(
      tlv(
        0x30,
        Buffer.concat([
          alg,
          tlv(0x03, Buffer.concat([Buffer.from([opts.unused ?? 0]), key])),
        ]),
      ),
    );
  };
  const ed25519Spki = new Uint8Array(
    Buffer.concat([
      Buffer.from('302a300506032b6570032100', 'hex'),
      label('an ed25519 key'),
    ]),
  );
  const x25519Spki = new Uint8Array(
    Buffer.concat([
      Buffer.from('302a300506032b656e032100', 'hex'),
      keyA1.publicKey,
    ]),
  );
  const pkcs1 = new Uint8Array(tlv(0x30, Buffer.concat([int(n), int(65537n)])));
  const rsaKeyChecks = [
    {
      name: 'a valid 4096-bit key',
      spki: b64(UNPUBLISHED_SPKI),
      kid: hex(sha256(UNPUBLISHED_SPKI)),
    },
    {
      name: "this repository's published test key",
      spki: b64(rsaA.publicKeySpki),
      code: 'published_key',
    },
    {
      name: 'a 2048-bit modulus',
      spki: b64(spki({ n: n >> 2048n })),
      code: 'wrong_modulus_size',
    },
    {
      name: 'a 4097-bit modulus',
      spki: b64(spki({ n: (n << 1n) | 1n })),
      code: 'wrong_modulus_size',
    },
    { name: 'exponent 3', spki: b64(spki({ e: 3n })), code: 'wrong_exponent' },
    { name: 'an Ed25519 key', spki: b64(ed25519Spki), code: 'not_rsa' },
    { name: 'an X25519 key', spki: b64(x25519Spki), code: 'not_rsa' },
    {
      name: 'rsaEncryption without its NULL parameters',
      spki: b64(spki({ params: false })),
      code: 'non_canonical',
    },
    {
      name: 'a long-form length where a short one fits',
      spki: b64(spki({ longAlg: true })),
      code: 'non_canonical',
    },
    {
      name: 'an exponent with a leading zero byte',
      spki: b64(spki({ zeroE: true })),
      code: 'non_canonical',
    },
    {
      name: 'a trailing byte',
      spki: b64(Buffer.concat([UNPUBLISHED_SPKI, Buffer.from([0])])),
      code: 'malformed',
    },
    {
      name: 'unused bits in the bit string',
      spki: b64(spki({ unused: 1 })),
      code: 'malformed',
    },
    {
      name: 'a negative modulus',
      spki: b64(spki({ rawN: tlv(0x02, Buffer.from([0x80, 1, 2, 3])) })),
      code: 'malformed',
    },
    {
      name: 'a PKCS #1 RSAPublicKey, not an SPKI',
      spki: b64(pkcs1),
      code: 'malformed',
    },
    { name: 'not DER', spki: b64(utf8('not a key')), code: 'malformed' },
  ];

  const vectors = {
    description:
      'Sealed archive (v4) known-answer vectors. See SPEC.md, "Sealed archives". Generated by generate.ts; do not edit by hand.',
    keys: KEYS.map((k) => ({
      name: k.name,
      org: k.org,
      privateKey: hex(k.privateKey),
      publicKey: hex(k.publicKey),
      kid: k.kid,
    })),
    rsaKeys: RSA_KEYS.map((k) => ({
      name: k.name,
      org: k.org,
      privateKeyPkcs8: b64(k.privateKeyPkcs8),
      publicKeySpki: b64(k.publicKeySpki),
      kid: rsaKid(k),
      keyArn: k.keyArn,
    })),
    archive: publicCase(archive),
    commitmentKey: publicCase(commitmentKey),
    kms: publicCase(kms),
    // A record sealed to two KMS keys opens with the second when the first
    // key's holder can't unwrap, in either order.
    kmsFallthrough: {
      case: publicCase(kmsTwo),
      opens: [
        {
          keys: [{ name: rsaA.name, unwrap: 'fails' }, { name: rsaB.name }],
          openedWith: rsaBKid,
        },
        {
          keys: [{ name: rsaB.name, unwrap: 'fails' }, { name: rsaA.name }],
          openedWith: rsaAKid,
        },
      ],
    },
    kinds: {
      policyChecks: publicCase(policyChecks),
      a2aTask: publicCase(a2aTask),
      a2aMessage: publicCase(a2aMessage),
    },
    negative,
    rsaKeyChecks,
    replay,
    disclosure: {
      archive: publicCase(disclosable),
      disclosure: snake(recordOnly.disclosure),
      aad: hex(disclosureAad(recordOnly.disclosure)),
      wrap: recordOnly.wrap,
    },
    disclosureKms: {
      archive: publicCase(kms),
      disclosure: snake(kmsDisclosure.disclosure),
      aad: hex(disclosureAad(kmsDisclosure.disclosure)),
      wrap: kmsDisclosure.wrap,
    },
    disclosureWithChecks: {
      archive: publicCase(disclosable),
      checks: publicCase(rowChecks),
      disclosure: withChecksD,
      aad: hex(disclosureAad(withChecks.disclosure)),
      checksAad: hex(
        disclosureObjectAad(
          withChecks.disclosure,
          'policy-checks',
          rowChecks.envelopeSha256,
        ),
      ),
      wrap: withChecks.wrap,
      checksWrap: withChecks.checksWrap,
    },
    disclosureNegative,
  };
  writeFileSync(OUT, `${JSON.stringify(vectors, null, 2)}\n`);
  console.log(`wrote ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
