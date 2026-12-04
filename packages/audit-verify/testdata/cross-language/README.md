# Cross-language fixtures

`action-state-ts.json` holds values made by the TypeScript reference
libraries the TypeScript audit checker uses, so the Go audit checker can be
held to them (`go/cross_language_test.go`):

- `mmr`: the size, root and peaks of `@action-state-group/cll`'s `MmrTree`
  after 1, 2, 3, 7 and 1000 leaves, leaf `i` (from 1) being the SHA-256 of the
  UTF-8 text `leaf i`. Go's MMR must reproduce each.
- `checkpoints`: three CLL checkpoints over the same leaves, through 3, 7 and
  1000 of them, made as Spellguard's CLL mirror makes them (a
  `CheckpointRunner` with `entryCadence: 1` over a `MemoryStore`), with what
  `checkpointMetadata` reads from each. Go must verify each, read the same
  values, and find its sizes and roots equal to its own MMR's.
- `capsules`: two capsules sealed with `@action-state-group/agent-action-capsule`'s
  `sealCapsule` and written by `JSON.stringify`, each with its JCS text and a
  Producer Envelope from `signCapsuleId`. Go must recompute each capsule ID and
  JCS text and verify each envelope.

Every key is derived from a fixed test string: none is a real credential.
`generated_with` records the library versions.

## Regenerating

The generator is below. Save it outside the repository as
`generate-cross-language.mjs`, then, from the repository root:

```sh
node /path/to/generate-cross-language.mjs "$PWD" packages/audit-verify/testdata/cross-language/action-state-ts.json && pnpm exec biome format --write packages/audit-verify/testdata/cross-language/action-state-ts.json
```

It is deterministic: with the same library versions it writes the same bytes.

```js
// Generates packages/audit-verify/testdata/cross-language/action-state-ts.json
// from the TypeScript reference libraries the TypeScript audit checker uses:
// @action-state-group/cll (MMR, checkpoints) and
// @action-state-group/agent-action-capsule (capsules, Producer Envelopes).
//
// Usage: node generate-cross-language.mjs <repo root> <output file>
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [repo, output] = process.argv.slice(2);
const pkg = (name) =>
  import(pathToFileURL(`${repo}/node_modules/@action-state-group/${name}/dist/index.js`).href);
const cll = await pkg('cll');
const aac = await pkg('agent-action-capsule');

const sha256 = (text) => new Uint8Array(createHash('sha256').update(text, 'utf8').digest());
const hex = (bytes) => Buffer.from(bytes).toString('hex');
// Leaf i (from 1) is SHA-256 of the UTF-8 text "leaf i".
const leaf = (i) => sha256(`leaf ${i}`);

// MMR size, root and peaks after 1, 2, 3, 7 and 1000 leaves.
const mmr = [];
const tree = new cll.MmrTree();
for (let i = 1; i <= 1000; i += 1) {
  await tree.append(leaf(i));
  if ([1, 2, 3, 7, 1000].includes(i))
    mmr.push({
      leaves: i,
      size: Number(tree.size),
      root: hex(await tree.root()),
      peaks: tree.peakHashes().map(hex),
    });
}

// Checkpoints through 3, 7 and 1000 leaves, made as Spellguard's CLL mirror
// makes them: a CheckpointRunner with entryCadence 1 over the log's entries.
const logId =
  'spellguard.audit/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002';
const identity = cll.createCheckpointIdentity(sha256('audit-verify cross-language CLL checkpoint key'));
const store = new cll.MemoryStore();
let now = Date.parse('2026-11-30T12:00:00.000Z');
const runner = new cll.CheckpointRunner(store, {
  logId,
  identity,
  entryCadence: 1,
  scanLimit: 1000,
  clock: () => new Date(now),
});
const checkpoints = [];
let appended = 0;
for (const target of [3, 7, 1000]) {
  while (appended < target) {
    appended += 1;
    await store.append({ value: leaf(appended), appendedAt: new Date(now) });
  }
  now += 3_600_123;
  const signed = await runner.runOnce();
  if (!(await cll.verifyCheckpoint(signed.cose))) throw new Error('checkpoint does not verify');
  const meta = await cll.checkpointMetadata(signed.cose);
  checkpoints.push({
    leaves: target,
    cose: hex(signed.cose),
    log_id: meta.logId,
    size: Number(meta.size),
    root: meta.root,
    peaks: meta.peaks.map(hex),
    previous_size: Number(meta.previousSize),
    previous_root: meta.previousRoot,
    key_id: meta.keyId,
    timestamp: meta.timestamp,
  });
}

// Capsules sealed with sealCapsule, written as JSON.stringify writes them,
// each with a Producer Envelope from signCapsuleId.
const signer = aac.createEd25519Identity(sha256('audit-verify cross-language capsule key'));
const bodies = [
  {
    spec_version: 'draft-mih-scitt-agent-action-capsule-05',
    format_version: '4',
    canonicalization_id: 'jcs',
    action_id: '7d0f7a52-3f6e-4f53-9d8e-0c8a8f2f9b11',
    action_type: 'decide',
    operator: '00000000-0000-4000-8000-000000000002',
    developer: 'agent-7',
    timestamp: '2026-11-30T12:34:56.789Z',
    disposition: { approver: 'policy', decision: 'reject', human_disposed: false, verdict_class: 'blocked' },
    assurance: { attestation_mode: 'self_attested', effect_mode: 'not_applicable', ledger_mode: 'standalone' },
    constraints: [
      { id: 'ai.spellguard.policy_check', result: 'fail', severity: 'high', blocking: true },
      { id: 'ai.spellguard.policy_check', result: 'pass', severity: 'unspecified', blocking: false },
    ],
    'ai.spellguard.audit_record': {
      format: 1,
      id: '7d0f7a52-3f6e-4f53-9d8e-0c8a8f2f9b11',
      agent_id: 'agent-7',
      direction: 'outbound',
      sender_id: 'agent-7',
      recipient_id: 'agent-9',
      timestamp: '2026-11-30T12:34:56.789Z',
      message_hash: 'ab'.repeat(32),
      attestation_level: 'bilateral',
      correlation_id: null,
      event_type: 'message',
      response_level: 'block',
      policy_checks: [
        { policy_id: 'pii', decision: 'deny', response_level: 'block', severity: 'high' },
        { policy_id: 'tone', decision: 'allow', response_level: null, severity: null },
      ],
      archive_ref: null,
      archive_sha256: null,
      verifier_id: 'verifier-1',
    },
  },
  {
    spec_version: 'draft-mih-scitt-agent-action-capsule-05',
    format_version: '4',
    canonicalization_id: 'jcs',
    action_id: 'unicode-and-escapes',
    action_type: 'fyi',
    operator: 'Ωperator',
    developer: 'dev@v1',
    timestamp: '2026-11-30T00:00:00Z',
    extension: {
      '😀': 'sorts before U+FF3A by UTF-16 code units, after it by code point',
      'Ｚ': 'fullwidth',
      é: 'e-acute',
      quote: 'q"b\\s\b\t\n\f\r\u0001\u001f\u007f\u2028\u2029',
      numbers: [0, -1, 9007199254740991, -9007199254740991],
      nested: { b: [true, false, null, [], {}], a: '' },
    },
  },
];
const capsules = [];
for (const body of bodies) {
  const sealed = await aac.sealCapsule(body);
  const text = JSON.stringify(sealed);
  const { capsule_id: _, ...rest } = aac.decodeStrictJson(text);
  const envelope = aac.signCapsuleId(sealed.capsule_id, signer);
  const verdict = await aac.verifyProducerEnvelope(sealed.capsule_id, envelope);
  if (!verdict.ok) throw new Error('envelope does not verify');
  capsules.push({
    text,
    capsule_id: sealed.capsule_id,
    jcs: new TextDecoder().decode(aac.jcs(rest)),
    envelope: hex(envelope),
    public_key: hex(verdict.publicKey),
  });
}

const versions = {};
for (const name of ['cll', 'agent-action-capsule']) {
  const { default: manifest } = await import(
    pathToFileURL(`${repo}/node_modules/@action-state-group/${name}/package.json`).href,
    { with: { type: 'json' } }
  );
  versions[`@action-state-group/${name}`] = manifest.version;
}
writeFileSync(
  output,
  `${JSON.stringify({ generated_with: versions, leaf: 'SHA-256 of the UTF-8 text "leaf <i>", i from 1', mmr, checkpoints, capsules }, null, 2)}\n`,
);
```
