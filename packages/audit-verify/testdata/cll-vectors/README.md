# Checkpointed Local Log conformance vectors

The Checkpointed Local Log's own conformance vectors
([draft-mih-scitt-checkpointed-local-log](https://datatracker.ietf.org/doc/draft-mih-scitt-checkpointed-local-log/)),
copied unchanged from
[action-state-group/checkpointed-local-log](https://github.com/action-state-group/checkpointed-local-log)
at commit `66043701e093eaf06e66c05a86a5f13d0021f527` (tag `ts/v0.4.0`, the
release of `@action-state-group/cll` the TypeScript audit checker uses).

| Here | Source path |
|---|---|
| `mmr-conformance-vectors/README.md`, `vectors.json` | the same |
| `checkpoint-conformance-vectors/README.md`, `vectors.json`, `cose-vectors.json`, `ed25519-vectors.json` | the same |
| `commitment-conformance-vectors/README.md`, `vectors.json` | the same |
| `LICENSE` | `LICENSE-APACHE` |

Not copied: the Python generators and reference verifiers in those
directories; `checkpoint-conformance-vectors/receipt-vectors.json`, which
tests witness receipts, which the audit checker does not read; and the other
vector sets (`backend-`, `runner-`, `mmr-profile-` and `cll-02-vectors`),
which test storage backends, the checkpoint runner and draft profiles rather
than MMR roots or checkpoint verification.

The source repository has no checksum file for these directories, so
`SHA256SUMS` here is ours: the SHA-256 of each copied file, recorded when it
was copied, after its git blob hash was checked against the repository's tree
at the commit. `go test` checks it (`TestVendoredVectorChecksums`), so never
reformat these files.

**License:** the source repository licenses its implementation code, tests
and tooling under Apache-2.0 (`LICENSE-APACHE`, copied here as `LICENSE`) and
its specification text under BSD-3-Clause. These vectors are test material.

## Fetching them again

From the repository root:

```sh
d=$(mktemp -d) && gh api repos/action-state-group/checkpointed-local-log/tarball/66043701e093eaf06e66c05a86a5f13d0021f527 | tar -xz -C "$d" --strip-components=1 && cp "$d/LICENSE-APACHE" packages/audit-verify/testdata/cll-vectors/LICENSE && tar -C "$d" -cf - mmr-conformance-vectors/README.md mmr-conformance-vectors/vectors.json checkpoint-conformance-vectors/README.md checkpoint-conformance-vectors/vectors.json checkpoint-conformance-vectors/cose-vectors.json checkpoint-conformance-vectors/ed25519-vectors.json commitment-conformance-vectors/README.md commitment-conformance-vectors/vectors.json | tar -xf - -C packages/audit-verify/testdata/cll-vectors
```

Then check them: `shasum -a 256 -c SHA256SUMS` in this directory.

## How the Go audit checker uses them

`go/cll_vectors_test.go` runs every case:

- **`mmr-conformance-vectors/`**, 27 cases. Each `root` case's size and root
  must be the Go MMR's after the same leaves. Each `consistency` case must
  verify as it expects with the consistency check a checkpoint's proof goes
  through; the two from an empty MMR are checked for their shape only, since
  CLL's verifiers, the TypeScript one included, refuse an empty old MMR (a
  log's first checkpoint carries no proof). The `inclusion` and `range` cases
  are verified by test-only verifiers built on the production leaf, parent and
  peak arithmetic: the audit checker rebuilds the whole MMR and never checks
  either kind of proof.
- **`commitment-conformance-vectors/`**, 12 cases. The checkpoint's
  commitment reader must decode each positive case to its peaks and no
  must-fail case to them.
- **`checkpoint-conformance-vectors/cose-vectors.json`**, 2 checkpoints, each
  in its current and its pre-02 form. Each must verify, carry `claims_hex` as
  its payload, and state the log id, sizes, roots, key and time of the
  `vectors.json` record of the same name, whose key is the fixture seed's. The
  record's own JSON signing body, digests and signature (CLL's JSON
  projection) are not checked: the audit checker reads only the COSE form.
- **`checkpoint-conformance-vectors/ed25519-vectors.json`**, 54 signatures and
  14 checkpoints. Each must verify exactly when the case says, under the strict
  Ed25519 rules (13 of the refused signatures are ones Go's `crypto/ed25519`
  alone accepts).
