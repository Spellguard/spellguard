# Agent Action Capsule conformance vectors

The capsule draft's own conformance vectors
([draft-mih-scitt-agent-action-capsule](https://datatracker.ietf.org/doc/draft-mih-scitt-agent-action-capsule/)),
copied unchanged from
[action-state-group/agent-action-capsule](https://github.com/action-state-group/agent-action-capsule)
at commit `070dda056b2d339cb70a67791548009ea571146e` (tag `ts/v0.17.0`, the
release of `@action-state-group/agent-action-capsule` the TypeScript audit
checker uses).

| Here | Source path |
|---|---|
| `capsule/` | `vectors/capsule/` |
| `producer-envelope/` | `vectors/producer-envelope/` |
| `json-nesting/` | `vectors/json-nesting/` |
| `LICENSE` | `LICENSE` |

Each set's `SHA256SUMS` is the source repository's and covers every file in
the set. `go test` checks them (`TestVendoredVectorChecksums`), so never
reformat these files: a formatter leaves the JSON's meaning alone but makes
the files no longer Action State Group's.

**License:** BSD-3-Clause, Copyright (c) 2026 Action State Group, Inc. See
`LICENSE`.

## Fetching them again

From the repository root:

```sh
d=$(mktemp -d) && gh api repos/action-state-group/agent-action-capsule/tarball/070dda056b2d339cb70a67791548009ea571146e | tar -xz -C "$d" --strip-components=1 && cp -R "$d/vectors/capsule" "$d/vectors/producer-envelope" "$d/vectors/json-nesting" "$d/LICENSE" packages/audit-verify/testdata/aac-vectors/
```

Then check each set: `shasum -a 256 -c SHA256SUMS` in its directory.

## How the Go audit checker uses them

`go/capsule_vectors_test.go` runs every vector:

- **`producer-envelope/`**: all 49 cases reach their expected result, finding
  code and authenticated public key.
- **`json-nesting/`**: all 9 cases. The strict reader accepts nesting to 128
  levels and refuses 129, and an accepted case's RFC 8785 text is its own.
- **`capsule/`**: all 144 cases. For each, the capsule ID the reader
  recomputes must equal `capsule_id_recomputed` (for a store case, the ID of
  each capsule in the ledger), and the JCS text must equal
  `canonical_preimages` where the case gives it: 166 IDs, 107 preimages. The 11
  cases whose ID the draft does not recompute (a float, an unsafe integer, a
  format version other than `"4"`, a `canonicalization_id` other than `"jcs"`)
  must be refused for the same finding code. Every single-capsule case's
  carried `capsule_id` must match the recomputed one exactly when the case has
  no `capsule_id_mismatch` finding.

The audit checker implements only the parts of Class 1 verification a
Spellguard capsule can reach: the strict JSON rules, the format and
canonicalization declarations, and the capsule ID (checks 1 and 2 for the
members Spellguard uses). Its own profile check (`SPEC.md`, "The capsule")
fixes `disposition` and `assurance` to exact values and allows no other
member, so a capsule carrying any member the remaining rules read fails that
check (`capsule_invalid`) before those rules would apply. For the 70 vectors
whose verdict rests on such a rule, the tests check the capsule ID but not the
verdict:

| Rule category | Vectors | What the rule reads |
|---|---|---|
| Chains and stores | 26 | `chain`, across a store of capsules (check 6) |
| References | 15 | `references` (checks 1, 6 and 8) |
| Types of other members | 14 | a list or object where a string belongs, in members other than Spellguard's (`chain.relation`, `effect.type`, `epoch_id`, ...), or in `disposition`, whose values the profile fixes |
| Effects | 6 | `effect` (checks 3, 4 and 5) |
| Retention declarations | 6 | `retention` |
| Provenance and reasoning blocks | 4 | `provenance_mode`, `self_reported_reasoning`, `domain`, `provenance` |

One vector (`reference-mixed-checks`) is in both the references row and the
types row; the rows hold 70 vectors in all. The test log names the counts, and
the test fails on a finding code it does not classify, so a new rule in a
newer vector set is noticed.

Two choices the vectors leave open:

- **Repeated member names.** The draft does not mention them. The TypeScript
  reference reader (`decodeStrictJson`) refuses a name repeated in one object,
  and the Go reference (`encoding/json`) keeps the last value. This checker
  refuses them, as the TypeScript one does, so both checkers read a capsule the
  same way.
- **The envelope's Ed25519.** The draft's "Conventions" say the Producer
  Envelope signature is not yet required to be strict, and the reference
  verifiers use their platform's Ed25519. This checker uses Go's
  `crypto/ed25519`. A capsule's key is trusted only when it is a published
  Verifier key, which is never of small order.
