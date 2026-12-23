# Test vectors

Shared by the Go and TypeScript verifiers, so both agree with every outcome.

## `scenarios/`

Each directory is one case, built from the same valid stream with one thing
changed (the generator says what):

| File | What it is |
|---|---|
| `manifest.json`, `records.jsonl` | The export bundle, as SPEC.md describes it |
| `s3.json` | The bucket the verifier reads: every object version (key, version id, last-modified time, lock mode, retain-until date, and `body`, or `body_hex` for a binary object such as a CLL checkpoint) and every delete marker. `get_status` and `get_version_id` make a read fail or answer with another version id |
| `state.json` | Optional: checkpoints saved by an earlier run, in the state file's shape |
| `expected.json` | `now`, the `allowed_buckets`, and the expected `ok`, `counts`, `signatures`, `capsules`, `cll` (the count of CLL checkpoints read and the highest seq, or `null` when the export has none) and sorted, de-duplicated finding `codes`; `diffs`, `signed_diffs` and `capsule_diffs` where a changed record's fields are checked |

A test serves `s3.json` from a fake S3 that answers like the real one: an XML
declaration line, then a namespaced single-line `ListVersionsResult`, keys
listed strictly after `key-marker`, at most `max-keys` entries, and GET
responses with `x-amz-version-id`, `x-amz-object-lock-mode` and
`x-amz-object-lock-retain-until-date`.

Scenarios whose names start with `evidence_`, `capsule_`, `cll_`,
`human_approval_` or `management_statement_` carry Agent Action Capsules and
CLL checkpoints (SPEC.md, "Agent Action Capsules", "Management capsules",
"Human approval capsules", "Management statements" and "CLL checkpoints"). The
`human_approval_` ones make record 6 a person's decision, and the
`management_statement_` ones make record 4 a Management statement, both signed
with Management's audit key. The generator makes them with the Evidence Layer's
reference libraries (`@action-state-group/agent-action-capsule` and
`@action-state-group/cll`), so they are what a conforming producer writes.

The vectors are generated. To change them, edit `generate.mjs`, then run it and
format the JSON (string contents are unaffected):

```sh
node packages/audit-verify/testdata/generate.mjs
pnpm exec biome format --write packages/audit-verify/testdata/scenarios
```

Running both again produces the same bytes.

## `s3-xml/`

Two real `ListObjectVersions` responses from an S3 Object Lock bucket, with the
bucket renamed and the owner id zeroed:

- `real-list.xml`: one version, no start key.
- `real-list-after-marker.xml`: the same prefix listed after the key of seq 1,
  which returns nothing. S3 lists keys strictly after `key-marker`.

## `sealed-v4/`

Sealed archive (format v4) vectors, shared by the sealer in
`@spellguard/sealed-archive` and both openers, that package and `go/sealed`
(SPEC.md, "Sealed archives"):

- `vectors.json`:
  - `keys` and `rsaKeys`: X25519 keys and two RSA keys standing in for AWS
    KMS keys (published on purpose; they open only these vectors, and both
    sides refuse them as recipients);
  - `archive`, `commitmentKey`, `kms` (one KMS and one X25519 recipient) and
    `kinds` (`policy-checks`, `a2a-task`, `a2a-message`), each with the fixed
    randomness that produced it, so a sealer must reproduce each envelope
    byte for byte. RSA-OAEP is randomized, so the KMS wraps were made with a
    fixed OAEP seed by the generator: a sealer reproduces everything else,
    and an opener opens them with the RSA key as its unwrapper;
  - `kmsFallthrough`: a record sealed to both KMS keys that must open with
    the second when the first key's holder fails (`unwrap: "fails"`), in
    either order;
  - `negative`: envelopes an opener must refuse, each with the key to try
    (or `keys`, several tried in order, a holder marked `fails` refusing),
    the trust entries (`{kid, type, keyArn}`) and the refusal code;
  - `rsaKeyChecks`: KMS public keys and the check's id or code;
  - `replay`: sealed archives for the replay scenarios (`../generate.mjs`);
  - `disclosure`, `disclosureKms`, `disclosureWithChecks`: disclosure wraps
    built by the TypeScript package's `buildDisclosureWrap`, which the Go
    opener's `OpenDisclosed` must open, and `disclosureNegative`, which it
    must refuse.
- The RSA test key standing in for an AWS KMS key is in `vectors.json`
  (`rsaKeys[].privateKeyPkcs8`, PKCS #8 DER in base64), published on purpose;
  the generator reuses it. It isn't a `.pem` file: the repository ignores
  those, and a PEM private key trips secret scanners.
- `rfc9180-base-x25519-sha256-aes256gcm.json`: the official RFC 9180 vector for
  this suite (mode_base, KEM 0x0020, KDF 0x0001, AEAD 0x0002), from the CFRG
  `test-vectors.json`, so the HPKE libraries are checked on their own.

To change them, edit `sealed-v4/generate.ts`, then run it and format the JSON;
the replay scenarios read `replay`, so regenerate them after:

```sh
pnpm exec tsx packages/audit-verify/testdata/sealed-v4/generate.ts
pnpm exec biome format --write packages/audit-verify/testdata/sealed-v4
node packages/audit-verify/testdata/generate.mjs
pnpm exec biome format --write packages/audit-verify/testdata/scenarios
```

## `aac-vectors/` and `cll-vectors/`

The Evidence Layer's own conformance vectors, copied at a fixed commit from
their source repositories, with their licenses; each directory's README names
the commit and how to fetch them again. Both audit checkers run the capsule
and Producer Envelope vectors through the checks they use for capsules. The Go checker, which implements those checks itself, also runs the CLL MMR and
checkpoint vectors. `cross-language/` holds values the TypeScript reference
libraries produced, which the Go checker must reproduce.

## `agent-report-vectors.json`

Vectors for signed agent reports (SPEC.md, "Checking an agent's signature"):

- `configuration_digest`: canonical RFC 8785 text, per-source SHA-256 digests,
  and final configuration digests for `claude_code` and `codex` plugin inputs
  with path replacement, secret redaction, URL stripping, unreadable sources
  and dropped UI state.
- `signature_verification`: a public Ed25519 key, its fingerprint, key proof,
  `agent-report-key` statement, signed commit report text, valid signature, and
  tampered text. Holds public verification values only.
