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

## `aac-vectors/` and `cll-vectors/`

The Evidence Layer's own conformance vectors, copied at a fixed commit from
their source repositories, with their licenses; each directory's README names
the commit and how to fetch them again. Both audit checkers run the capsule
and Producer Envelope vectors through the checks they use for capsules. The Go
checker, which implements those checks itself, also runs the CLL MMR and
checkpoint vectors. `cross-language/` holds values the TypeScript reference
libraries produced, which the Go checker must reproduce.
