# Spellguard audit checkpoints: format and verification

**Format version 1.** This document is enough to write your own audit checker. The
Go and TypeScript implementations in this package follow it and are tested
against the same examples in `testdata/`.

**Terms.** An *audit checker* is any program that checks an export against its
checkpoints, such as the two in this package. A *Verifier* is the Spellguard
service that checks agent traffic against policy and signs the audit records it
reports (see [Signed records](#signed-records)). They are different things.

## What it proves

Any change to, or deletion of, an audit record after its checkpoint is detected,
even one Spellguard makes. You check this yourself, reading the checkpoints
directly from AWS S3. Records signed by a Verifier are also protected from the
moment they were written: a change to a signed field is detected even if it was
made before the first checkpoint.

What it does not prove:

- That a record was true when it was written. A Verifier signs what it saw; a
  compromised Verifier could sign something false.
- Anything about an unsigned record before its first checkpoint. Checkpoints are
  written hourly, so such a record can be changed undetected for up to about an
  hour after it is written, and any record can be deleted undetected in that
  hour.
- Anything about records in an organization stream you did not export.

## How it works

Every hour, Spellguard writes one or more **checkpoint objects** for each
organization that has new audit records. Each object lists the SHA-256 of every
record it covers, and the SHA-256 of the previous object, so the objects form a
chain.

The objects are stored in an Amazon S3 bucket with **Object Lock in compliance
mode**. A compliance lock cannot be removed or shortened by anyone, including
the AWS account's root user, until it expires. Spellguard cannot rewrite a
checkpoint after it is written, only add new ones.

To verify, you export your records and a set of short-lived, read-only S3 links
to your stream (presigned URLs). The audit checker fetches the checkpoints from S3
itself, so Spellguard cannot substitute them, and checks every record against
them.

## Checkpoint objects

Object keys:

```
audit-checkpoints/<generation>/<organization id>/<seq>.json
```

- `generation` is a UUID that identifies one Spellguard database. A database
  that is rebuilt from scratch starts a new generation, and so new streams.
- `seq` is the object's position in the stream, starting at 1, written as 12
  decimal digits with leading zeros (`000000000001.json`).

Each object is one line of JSON, UTF-8, ending in `\n`. The SHA-256 of an object
is the SHA-256 of its exact bytes, newline included, written as 64 lowercase hex
characters.

Fields, in this order:

| Field | Type | Meaning |
|---|---|---|
| `format` | number | Always `1` |
| `generation` | string | Same as in the key |
| `stream` | string | The organization id, same as in the key |
| `seq` | number | Same as in the key |
| `previous_sha256` | string or null | SHA-256 of object `seq - 1`; `null` only when `seq` is 1 |
| `written_at` | string | When Spellguard created the object (ISO 8601, UTC). Claimed by Spellguard; the S3 upload time is the trusted time |
| `kind` | string | `records`, `disposal` or `heartbeat` |
| `reason` | string | `disposal` only: why the records were deleted |
| `retention_days` | number or null | `disposal` only: the retention period, when `reason` is `retention` |
| `leaves` | array | See below |

**`records`** objects list records being checkpointed for the first time:

```json
{"format":1,"generation":"…","stream":"…","seq":7,"previous_sha256":"…","written_at":"2026-11-10T22:17:03.120Z","kind":"records","leaves":[{"id":"…","sha256":"…"}]}
```

A record appears in exactly one `records` object, ever.

**`disposal`** objects announce records that were deleted after they were
checkpointed. Each leaf names the record, its SHA-256, and the `records` object
that listed it:

```json
{"format":1,…,"kind":"disposal","reason":"retention","retention_days":30,"leaves":[{"id":"…","sha256":"…","checkpoint_seq":7}]}
```

`reason` is one of:

| Reason | Meaning |
|---|---|
| `retention` | Removed by the organization's retention policy |
| `owner_purge` | Purged at the organization owner's request |
| `organization_deletion` | The organization was deleted |
| `unattributed` | Deleted outside any of those paths. Spellguard records every deletion as it happens, including ones made directly in the database, and announces those with this reason |

A deletion is announced in the first hourly run after it happens.

**`heartbeat`** objects have no leaves. A stream with nothing new for 23 hours
gets one, so a stream that stopped is visible rather than looking quiet.

## Records

A checkpointed record is one line of JSON text. Its SHA-256 is the SHA-256 of
that exact UTF-8 text, with no trailing newline. Verifiers never rebuild the
text; they hash what the export gives them and parse it only to display it.

Fields (format 1): `format`, `id`, `organization_id`, `agent_id`, `direction`,
`message_hash`, `sender_id`, `recipient_id`, `timestamp`, `attestation_level`,
`correlation_id`, `policy_checks`, `response_level`, `severity`, `verifier_id`,
`verifier_signature`, `commitment_tx_id`, `event_type`, `archive_ref`,
`needs_review`, `metadata`, `created_at`.

`verifier_signature` holds the Verifier's signature when the record is signed
(see [Signed records](#signed-records)). Any other value is not a signature:
records written before signing began hold a placeholder such as `sig_…`, and
records written by Spellguard's control plane hold an empty string. Do not treat
those as signatures.

## Signed records

A Spellguard **Verifier** (the service that checks agent traffic against policy)
signs each record it reports, before the record reaches Spellguard's database,
with its own Ed25519 **audit signing key**. A signature therefore covers a
record from the moment it was written, including the hour before its first
checkpoint, and a change to a signed field is detected whenever it was made.
Records that Spellguard's control plane writes itself carry no signature.

### `verifier_signature`

In a signed record, `verifier_signature` is:

```
ed25519:<key id>:<signature>
```

- `key id`: the first 16 hex characters of the SHA-256 of the key's 32-byte
  public key, lowercase.
- `signature`: the 64-byte Ed25519 signature, as 128 lowercase hex characters.

### The signed record

The signature is over the exact UTF-8 bytes of the **signed record**: one line
of JSON with these fields, in this order. The export carries it beside the
record (`signed_record`, below). An audit checker checks the signature on those bytes,
then compares the signed values with the record's own.

| Field | Type | Compared with the record's |
|---|---|---|
| `format` | number | Always `1` |
| `key_id` | string | the key id in `verifier_signature` |
| `id` | string | `id` |
| `agent_id` | string | `agent_id` |
| `direction` | string | `direction` |
| `sender_id` | string | `sender_id` |
| `recipient_id` | string | `recipient_id` |
| `timestamp` | string (ISO 8601) | `timestamp`, as an instant, to the millisecond |
| `message_hash` | string (hex) | `message_hash`, ignoring case |
| `attestation_level` | string | `attestation_level` |
| `correlation_id` | string or null | `correlation_id` |
| `event_type` | string | `event_type` |
| `response_level` | string | `response_level` |
| `policy_checks` | array | `policy_checks`: the same number of checks, in the same order, each with the same `policyId`, `decision`, `responseLevel` and `severity` (signed as `policy_id`, `decision`, `response_level` and `severity`; `null` when absent). Spellguard stores most records' checks as a JSON string holding the array, so a string is parsed first |
| `archive_ref` | string or null | `archive_ref` |
| `archive_sha256` | string or null | not compared: the SHA-256 of the archived message object the Verifier wrote, when it wrote one. A replay of the session compares it with the archive |
| `verifier_id` | string | `verifier_id` |
| `signed_at` | string (ISO 8601) | not compared: when the Verifier signed |

Strings compare exactly unless the table says otherwise; `null` equals only
`null`. Fields of the record that are not signed (`severity`, `needs_review`,
`metadata`, `created_at`, the rest of each policy check) are covered by the
checkpoint only.

### Verifier keys

Each Verifier audit signing key is published once in the same locked bucket,
before records signed with it count:

```
audit-checkpoints/keys/<key id>.json
```

The object is one line of JSON, UTF-8, ending in `\n`, with these fields in
this order:

```json
{"format":1,"kind":"verifier-audit-key","algorithm":"ed25519","key_id":"…","public_key":"<64 hex characters>"}
```

It is locked in compliance mode like a checkpoint. Its **upload time**, the
`LastModified` of its oldest version, is the time from which the key vouches for
records: a key cannot vouch for a record dated before it was published, so a
key stolen later cannot be used to sign records into the past.

## Agent Action Capsules

A Verifier can also state each record it signs as an **Agent Action Capsule**:
the record format of the open Evidence Layer,
[draft-mih-scitt-agent-action-capsule](https://datatracker.ietf.org/doc/draft-mih-scitt-agent-action-capsule/)
(format 4), a profile of IETF SCITT (RFC 9943). It signs the capsule's id with
the same audit signing key, in a **Producer Envelope**: a COSE_Sign1 object
whose payload is the capsule id's 32 bytes and whose `kid` is the key's 32-byte
public key (the draft's "Producer Envelope wire profile"). Anyone with a
conforming capsule verifier can then check the capsule without Spellguard's
code.

A capsule states the same decision as the signed record, in a shared format; it
adds no claim of its own. It is not part of the checkpointed record. A record
may have no capsule: records written before capsules were turned on, records
whose organization the Verifier did not know, and records Spellguard's control
plane writes, except a person's decision and a Management statement
([Management capsules](#management-capsules)). A missing capsule proves nothing
either way.

### The capsule

A capsule is a JSON object. Its `capsule_id` is the SHA-256 of the JSON
Canonicalization Scheme (RFC 8785) text of every other member, as the draft
defines. Spellguard's capsules hold exactly these members:

| Member | Value |
|---|---|
| `spec_version` | `"draft-mih-scitt-agent-action-capsule-05"` |
| `format_version` | `"4"` |
| `canonicalization_id` | `"jcs"` |
| `capsule_id` | 64 lowercase hex characters |
| `action_id` | the record's `id` |
| `action_type` | `"decide"` |
| `operator` | the record's `organization_id` |
| `developer` | the record's `agent_id` |
| `timestamp` | the record's `timestamp` (RFC 3339, UTC, ending in `Z`) |
| `disposition` | see below |
| `assurance` | `{"attestation_mode": "self_attested", "effect_mode": "not_applicable", "ledger_mode": "standalone"}` |
| `constraints` | one constraint record per policy check, in order; see below |
| `ai.spellguard.audit_record` | the signed record's values, see below |

**`disposition`** follows from `response_level`:

| `response_level` | `disposition` |
|---|---|
| `block`, `quarantine` | `{"approver": "policy", "decision": "reject", "human_disposed": false, "verdict_class": "blocked"}` |
| `rate_limit` | `{"approver": "policy", "decision": "reject", "human_disposed": false, "verdict_class": "denied"}` |
| anything else | `{"approver": "policy", "decision": "accept", "human_disposed": false}` |

A capsule records the Verifier's decision, not its effect, so it has no
`effect` member and `effect_mode` is `not_applicable`. A Verifier does not
observe whether a message it let through was delivered, and claims nothing
about it.

**`constraints`** holds, for each policy check in `ai.spellguard.audit_record`,
in the same order:

```json
{"id": "ai.spellguard.policy_check", "result": "pass", "severity": "info", "blocking": false}
```

- `result` is `"fail"` when the check's `decision` is `deny`, and `"pass"`
  otherwise.
- `blocking` is `true` when the check's `decision` is `deny` and its
  `response_level` is `block`, `quarantine` or `rate_limit`.
- `severity` is the check's `severity`, or `"unspecified"` when it has none.

**`ai.spellguard.audit_record`** is a JSON object with the signed record's
fields ([The signed record](#the-signed-record)) except `key_id` and
`signed_at`: `format` (always `1`), `id`, `agent_id`, `direction`, `sender_id`,
`recipient_id`, `timestamp`, `message_hash`, `attestation_level`,
`correlation_id`, `event_type`, `response_level`, `policy_checks`,
`archive_ref`, `archive_sha256` and `verifier_id`, with the same types and
values the Verifier signs.

The export carries the capsule's exact text and the envelope's bytes beside the
record (`capsule` and `capsule_envelope`, below).

### Management capsules

Spellguard's control plane (Management) writes some audit records itself. Each
has `verifier_id` `management-worker`, `attestation_level` `unilateral` and an
empty `verifier_signature`. Management states two kinds of them as capsules: a
person's decision ([Human approval capsules](#human-approval-capsules)) and a
fact Management records about an agent's work
([Management statements](#management-statements)).

Management signs their Producer Envelopes with **Management's audit key**, an
Ed25519 key published once at `audit-checkpoints/keys/<key id>.json`, like a
Verifier key and with the same fields, except that `kind` is
`management-audit-key`.

The `verifier_id` in a capsule's `ai.spellguard.audit_record` decides whose
key must sign it: Management's audit key when it is `management-worker`, a
Verifier key otherwise. A Verifier key never vouches for a capsule that claims
to be Management's, and Management's key never vouches for a Verifier's.
Spellguard refuses to register a Verifier with the id `management-worker`, in
any case.

A Management capsule commits to a **statement** the record holds as text in
its `metadata`: the record's `message_hash` is the SHA-256 of the statement's
UTF-8 bytes, and the capsule states `message_hash`. The statement is in
`metadata.approval_statement` for a person's decision and in
`metadata.statement` for every other Management capsule. The capsule draft
keeps identifiers out of capsules, even as digests a guess could match, so the
capsule commits to what the statement says without holding it: whoever holds
the record can show what was stated, and no one can change it unnoticed.

### Human approval capsules

Management records each decision a person makes on an agent's work, such as
approving or rejecting a pull request, as an audit record of its own, and
states it as a capsule. Its `event_type` is `hitl.accepted` or
`hitl.rejected`, its `verifier_id` is `management-worker`, and its
`policy_checks` is `[]`. Such a capsule differs from a Verifier's in two ways:

- `disposition` follows from `event_type`, not `response_level`:
  `{"approver": "human", "decision": "accept", "human_disposed": true}` for
  `hitl.accepted`, and the same with `"reject"` for `hitl.rejected`.
- `constraints` is `[]`: a person's decision runs no policy.

A capsule whose `approver` is `human` is a person's decision only when its
`verifier_id` is `management-worker`.

The record names the person; the capsule does not. The record's
`metadata.approval_statement` holds a one-line JSON **approval statement**
(who decided, how, on what, and when, with a random 32-byte salt), so the
capsule commits to the person without naming them.

### Management statements

Management states each fact it records about an agent's work once, in an
audit record of its own, when the fact becomes known: an agent's report of a
commit, the result of a merge check, and so on. Nothing restates an earlier
statement; records about the same commit share its SHA as their
`correlation_id`.

- `event_type` names the fact, such as `commit.reported`. It never starts with
  `hitl.`: a person's decision is a human approval capsule.
- `disposition` and `constraints` follow from `response_level` and
  `policy_checks` exactly as in a Verifier's capsule
  ([The capsule](#the-capsule)). `approver` is never `human`.
- `metadata.statement` holds the statement: one line of JSON, an object with
  its own `kind` (lowercase words joined by hyphens, such as `commit`) and
  `format` (a positive integer), and the members that kind and format define.

An audit checker needs only the statement's exact text, so a new kind of
statement, or a new format of one, needs no change to an audit checker.

An event type does not say who stated a record. A Verifier can send a record
with any event type under its own id, and that record carries a valid Verifier
capsule. Who stated a record is its `verifier_id`: a reader of Management
statements keeps only records whose `verifier_id` is `management-worker`.

Every kind names a repository and a pull request the same way:

- `repository` is
  `{"forge":"<forge>","host":"<host>","id":<id>,"name":"<path>"}`. `forge`
  is the code host's kind (`"github"` or `"gitlab"`), `host` the instance's
  hostname (`"github.com"`, `"gitlab.com"`, or a self-managed host), `id` the
  forge's numeric repository or project id or `"not_recorded"`, and `name` the
  repository's path in lowercase (`owner/name` on GitHub; the full namespace
  path such as `acme/platform/api` on GitLab). A numeric id is unique only on
  its host.
- `pull_request` is `{"id":<id>,"number":<number>}`: the forge's numeric id of
  the pull request (or `"not_recorded"`) and its number in the repository. On
  GitLab this member name stays `pull_request` for format stability, holding the
  merge request's global numeric `id` and project-scoped `iid`.

A statement holds no code, diff text, prompt, commit message, pull request
title or file contents. A value the reporting agent controls, such as a branch
name, a session id or a file path, appears only as a **salted digest**: the
lowercase hex HMAC-SHA-256, keyed with the 32 bytes of the statement's `salt`
(64 hex characters), over the UTF-8 bytes of a label naming the value, a
newline, and the value. Whoever holds the value can show it matches. The salt
is in the statement, so whoever holds the statement can test a guess at a
value; whoever holds only the capsule, which carries the statement's hash,
cannot.

Audit checkers released before Management statements read such a capsule as
a Verifier's, do not find Management's key among the Verifier keys, and report
`capsule_key_unknown`, a warning.

### Commit statements

Management writes one when it accepts an agent's report of a commit: event
type `commit.reported`, `correlation_id` the commit SHA, the reporting agent
as `agent_id`, `response_level` `allow`. It states that Management accepted
the report, not a verdict on the commit. A repeated report with the same facts
writes none; a report with different facts, such as another session, writes a
new one. The record is of reports: a commit that no registered agent reported
has no statement.

Format 1, members in this order:

| Member | Value |
|---|---|
| `kind`, `format` | `"commit"`, `1` |
| `repository` | the repository, as above |
| `commit` | `{"sha", "branch_digest", "arrival"}`: the SHA in lowercase hex; the salted digest of the branch (label `branch`); how the commit reached the reporting machine, as the report stated it: `"made"`, `"replayed"`, `"pulled"` or `"unknown"`, or `null` when the report stated none |
| `agent` | `{"id", "named_in_report", "session_digest", "plugin", "version", "configuration"}`: the reporting agent's id, or `null` when a CI job reported a commit with no registered agent; `true` when the report claims the commit as the agent's work; the salted digest of the session or CI run id (label `session`); the plugin that sent the report as it stated it, `"claude_code"`, `"codex"`, `"grok_build"`, `"oh_my_pi"`, or `"copilot"`, or `null` when it stated none; `version` and `configuration` are `"not_recorded"` |
| `attribution` | `null` when the report claims no lines, else `{"agent_lines", "changed_lines", "share_bp", "files"}`: as the report stated them, not measured by Spellguard: the lines the reporting plugin attributed to the agent, the lines it counted as changed, the agent's share in basis points (0 to 10000), and how many files the report listed |
| `request`, `scope`, `checks` | `"not_recorded"` |
| `times` | `{"authored_at", "committed_at", "reported_at"}`: RFC 3339 UTC; `committed_at` is `null` when the report had none; `reported_at` equals the record's `timestamp` |
| `salt` | 64 lowercase hex characters |

`"not_recorded"` means the format does not record the fact, or Management did
not know it when it wrote the statement; `null` means the report carried no
value. A later format fills a `"not_recorded"` member or adds a member, and
never removes, renames or changes the meaning of one.

Format 2 is format 1 with `format` `2` and the `request` member filled: the
request the reporting session was working on, as Management resolved it when
it accepted the report. `scope` and `checks` stay `"not_recorded"`.

| Member | Value |
|---|---|
| `request` | `null` when the report stated no request, else `{"context", "task", "requester", "issue"}` |
| `request.context` | `"session"` from inside a session, or `"watcher"` from the daemon's commit watcher, as the report stated it |
| `request.task` | `null` when the report named no task, else `{"id", "check"}`: Management's check of the task the report named. `check` is `"verified"`, `"not_found"`, `"not_addressed_to_agent"`, `"framework_mismatch"`, `"created_after_report"` or `"ended_before_report"`; `id` is the task's UUID, or `null` when `check` is `"not_found"` |
| `request.requester` | `null` when Management names none, else `{"kind", "user_id", "agent_id", "github"}`, with the members a kind doesn't use `null`. `"person"`: a member sent the task, `user_id`. `"agent"`: an agent sent it, `agent_id`, and its owner when the report was accepted as `user_id`, or `null` when the agent was gone. `"github_account"`: the account that applied an issue label task's label, `github` as `{"id", "login"}`. `"agent_owner"`: the session named no task, and `user_id` is the reporting agent's owner when the report was accepted |
| `request.issue` | `null`, or `{"source": "task", "repository", "number"}` for an issue label task's issue, the repository as above; or `{"source": "branch", "number"}` for a GitHub issue in the statement's repository, or `{"source": "branch", "ticket"}` for a ticket key such as `"ENG-42"`, read from the branch name |

A requester is named only from a task whose check is `"verified"`. The issue
number or ticket key read from the branch name is in the clear: it matches
strict patterns that can't carry free text, and it says only what the branch
name contains, never that the commit is for that issue. The facts digest that
keeps a repeated report from writing a second statement covers the context
and the task id as the report stated them, not Management's reading of them.

Format 3 is format 2 with `format` `3` and the signed agent report members
filled (`agent.version`, `agent.configuration`, `agent.report`, and `checks`).
`request` stays as in format 2, and `scope` stays `"not_recorded"`:

| Member | Value |
|---|---|
| `agent.version` | `{"framework", "plugin"}`: the framework CLI version as reported, or `null`, and the plugin version, or `null`. `null` when the report carried no `agent_report` |
| `agent.configuration` | `{"model", "model_source", "permissions", "digest", "digest_format", "sources"}`: the model and permission mode as stated by the hook, environment or settings, plus the RFC 8785 configuration digest and per-source digests. `null` when the report carried no `agent_report` |
| `agent.report` | `{"text", "signature"}`: the exact one-line JSON text the plugin signed, and the 64-byte Ed25519 signature in unpadded base64url, or `null` when unsigned. `null` when the report carried no `agent_report` |
| `checks` | `{"report_signature": {"result", "key"}}`: `result` is `"valid"`, `"unsigned"`, `"key_not_active"` or `"no_report"`; `key` is the 64-character lowercase hex fingerprint of the checked key, or `null` when unsigned or absent |

### Blocked push statements

Management writes these when a coding-agent plugin reports a push
it stopped: event type `push.blocked`, one record per commit the push would
have sent, `correlation_id` that commit's SHA, the reporting agent as
`agent_id`. `response_level` is `block` and `policy_checks` holds one check:
the reason code as `policyId`, `deny`, `block`. The capsule is a blocked
rejection with one blocking constraint.

The plugin states what it saw, as the reason code. Management states its own
reading of the agent row when the report arrived. A report from a quarantined
or deleted agent is accepted for 30 days after its access was revoked, so the
record can show an attempt after revocation; such a record says
`"secret_revoked": true`. A blocked push statement never allows, clears or
counts towards anything.

Format 1, members in this order:

| Member | Value |
|---|---|
| `kind`, `format` | `"blocked-push"`, `1` |
| `repository` | the repository, as above |
| `commit_sha` | a commit the push would have sent, or the push's head when it would have sent none |
| `push` | `{"id", "head_sha", "commits_named", "commits_outgoing", "branch_digest"}`: a UUID Management minted for the report, shared by every record from it; the commit the push's source resolved to; how many commits the report named (at most 100, the newest); how many the plugin found the push would send, or `"not_recorded"` when it could not list them; the salted digest of the destination branch (label `branch`), or `null` when the push had no single branch the plugin could name |
| `reason` | why the plugin stopped the push. It describes the push, not this commit |
| `agent` | `{"id", "plugin", "status", "secret_revoked", "deleted"}`: the reporting agent's id; `"claude_code"` or `"codex"`; Management's reading of the agent when the report arrived: `"active"`, `"flagged"`, `"quarantined"` or `"paused"`, whether its secret was revoked, whether it was deleted |
| `times` | `{"blocked_at", "reported_at"}`: RFC 3339 UTC; when the plugin stopped the push, as it stated; `reported_at` equals the record's `timestamp` |
| `salt` | 64 lowercase hex characters, minted by the plugin for the report. Every record from one report shares it |

The reason codes:

| Code | What the plugin saw |
|---|---|
| `credential_absent` | no Spellguard GitHub credential on the machine |
| `credential_unavailable` | no usable Spellguard GitHub credential for the repository: outside the grant, another agent's, malformed, or wiped by a quarantine |
| `revoked_on_machine` | its stored state said Spellguard revoked the credential or no longer recognized the agent |
| `agent_not_recognized` | Spellguard refused the agent's identity when the plugin checked |
| `credential_revoked` | Spellguard said the credential was revoked when the plugin checked |
| `secret_scan_match` | the push secret scan matched a pattern in a commit the push would send; the `secret-scan` statement says which |

A stop about the command's shape is not reported and has no record, because
the plugin can name no repository or commit and the agent clears it by
rephrasing the command: `command_unreadable`, `command_unparseable`,
`execution_directory_unknown`, `target_unattributed`,
`secret_scan_commits_change_first` and `secret_scan_directory_unknown`.

A commit gets at most one record per agent, reason and agent state for each
UTC day of `blocked_at`: a repeated report that day writes none.

### Push record statements

Management writes these when GitHub's audit log stream reports a push made
with a GitHub credential Spellguard issued: event type `push.recorded`, one
record per commit the push contained, `correlation_id` that commit's SHA, the
agent the credential was issued to as `agent_id` (or none), `response_level`
`allow`. The stream is the only source that names the credential a push used,
so these records need GitHub Enterprise Cloud with a configured stream.

Format 1, members in this order:

| Member | Value |
|---|---|
| `kind`, `format` | `"push-record"`, `1` |
| `repository` | the repository, as above; `id` is the stream event's `repository_id` |
| `commit_sha` | one commit the push contained |
| `source` | `"github_audit_log"` |
| `push` | `{"document_id", "before_sha", "after_sha", "branch_digest", "commits_in_push", "partial"}`: GitHub's `_document_id` for the stream event, so it can be matched against the organization's own copy of the stream; the push's before and after SHAs, or `null`; the salted digest of the branch (label `branch`), or `null` when the ref is not a branch; how many commits Spellguard resolved for the push; `true` when that is not all of them |
| `credential` | `{"kind", "id", "agent_id"}`: `"spellguard"`; Spellguard's id for the credential, never GitHub's token id or the token; the agent it was issued to, or `null` |
| `times` | `{"pushed_at", "recorded_at"}`: RFC 3339 UTC; the stream event's time; `recorded_at` equals the record's `timestamp` |
| `salt` | 64 lowercase hex characters |

Processing the same stream event again writes no second record.

### Agent report key statements

Management writes one `sg-provenance` row per key state change: `kind`
`"agent-report-key"`, `format` `1`, `correlation_id` the key's 64-character
lowercase hex fingerprint, and `verifier_id` `"management-worker"`.

| Event type | When |
|---|---|
| `report_key.registered` | a plugin registered a public key, as `"active"` or `"pending"` |
| `report_key.activated` | an owner or admin approved a pending key |
| `report_key.retired` | a key was retired |

Members, in order: `kind`, `format`, `agent` (`{"id", "plugin"}`), `key`
(`{"algorithm": "ed25519", "public_key", "fingerprint"}`), `state`
(`"active"`, `"pending"` or `"retired"`), `by` (`{"kind": "agent", "user_id": null}`
or `{"kind": "person", "user_id": "<uuid>"}`), `reason`
(`"first_key_for_secret"`, `"pending_approval"`, `"approved"`, `"replaced"`,
`"retired_by_person"` or `"new_secret"`), and `at` in RFC 3339 UTC.

### Checking an agent's signature

Neither audit checker in this package checks an agent's report signature yet;
that work is tracked in issue #2354. Until it ships, anyone with an export can
verify an agent's report offline with any Ed25519 library:

1. Verify the export and each Management capsule first, keeping only records
   whose `verifier_id` is `"management-worker"`.
2. From the commit statement, read `agent.report.text`, `agent.report.signature`,
   `checks.report_signature.key` and `times.reported_at`.
3. Find every `agent-report-key` statement whose `correlation_id` equals that
   fingerprint and whose `agent.id` and `agent.plugin` match the commit
   statement. Confirm the key was registered or activated at or before
   `times.reported_at` and was not retired at or before `times.reported_at`.
4. Confirm the SHA-256 of the key's 32 raw public key bytes equals the
   fingerprint.
5. Verify the Ed25519 signature over the UTF-8 bytes of
   `spellguard agent commit report v1\n` followed by `agent.report.text`.
6. Parse `agent.report.text` and confirm its `agent`, `plugin`, `repository`,
   `commit`, `arrival`, `attribution`, `framework_version`, `plugin_version`,
   `model`, `permissions` and `configuration` match `agent.version`,
   `agent.configuration` and the commit statement's own members.

`testdata/agent-report-vectors.json` holds configuration digest and Ed25519
signature verification vectors for this procedure.

## CLL checkpoints

Each stream is also kept as **Checkpointed Local Logs** (CLL,
[draft-mih-scitt-checkpointed-local-log](https://datatracker.ietf.org/doc/draft-mih-scitt-checkpointed-local-log/)):
append-only Merkle Mountain Ranges over the record SHA-256s, in the order the
`records` objects list them, seq 1 first.

The stream is cut into **segments**, each a CLL log of its own, so that no log
grows past what one writer can hold in memory. A segment holds whole `records`
objects, one after another. Spellguard starts a new segment when the next
`records` object would take the current one past 25,000 leaves. A segment's log
id names the seq of its first `records` object, as 12 digits:

```
spellguard.audit/<generation>/<organization id>/<first seq>
```

A checker needs no limit: each CLL checkpoint names its segment.

When it adds `records` objects to a segment, Spellguard signs a **CLL
checkpoint** over the segment through the last of them, and stores its exact
bytes, locked in compliance mode like the JSON objects, at:

```
audit-checkpoints/cll/<generation>/<organization id>/<seq>.cbor
```

where `seq` is the seq of the last `records` object it covers, as 12 digits.
Not every `records` object has a CLL checkpoint of its own: one checkpoint
covers every leaf of its segment before it. A segment always has a checkpoint
through its last `records` object before the next segment begins. `disposal`
and `heartbeat` objects add no leaves: the log is append-only, and a deleted
record's SHA-256 stays in it.

A CLL checkpoint is the CLL draft's COSE_Sign1 checkpoint
(`application/cll-checkpoint+cbor`). It names the log id, the MMR size, its
root and the previous checkpoint's in the same segment, and carries a
consistency proof from the previous one.

CLL checkpoints are signed with Spellguard's **CLL checkpoint key**, an Ed25519
key published once at `audit-checkpoints/keys/<key id>.json`, like a Verifier
key and with the same fields, except that `kind` is `cll-checkpoint-key`.

The CLL logs commit to the same records as the `records` objects. They add a
signed commitment in a shared format: a CLL verifier or witness can check a
record's inclusion, or that one checkpoint extends another, without this
format. Spellguard writes CLL checkpoints for a stream from seq 1, so an older
stream gets them for its earlier objects first, and until then the newest
`records` objects have none.

## The export bundle

An export is a directory with two files. A
[selection bundle](#selection-bundles) adds a third, its summary.

### `manifest.json`

```json
{
  "format": 1,
  "exported_at": "2026-11-10T22:40:00.000Z",
  "bucket": "spellguard-audit-checkpoints-prod",
  "region": "us-east-1",
  "generation": "…",
  "stream": "…",
  "prefix": "audit-checkpoints/<generation>/<stream>/",
  "urls_expire_at": "2026-11-17T22:40:00.000Z",
  "listing": ["https://…", "https://…"],
  "checkpoints": [
    {"seq": 1, "kind": "records", "written_at": "…", "leaf_count": 5000, "sha256": "…", "url": "https://…"}
  ],
  "records": {"from_seq": 1, "to_seq": 57, "pending": true},
  "keys": {
    "listing": "https://…",
    "objects": [{"key_id": "…", "url": "https://…"}]
  },
  "cll": {
    "log_id": "spellguard.audit/<generation>/<stream>/",
    "prefix": "audit-checkpoints/cll/<generation>/<stream>/",
    "listing": ["https://…"],
    "checkpoints": [{"seq": 1, "url": "https://…"}],
    "checkpoint_key": {"key_id": "…", "url": "https://…"}
  },
  "management_key": {"key_id": "…", "url": "https://…"}
}
```

- `listing` holds presigned `ListObjectVersions` URLs for the stream's prefix,
  in order. Page `i` (from 0) starts after the key of seq `i × 500`; page 0 has
  no start key. Each asks for up to 1,000 versions. The last page has no end, so
  it also reveals objects newer than the export.
- `checkpoints` lists every uploaded object Spellguard knows of, oldest first,
  with a presigned `GetObject` URL for each. `sha256`, `kind`, `written_at` and
  `leaf_count` are Spellguard's claims; the audit checker checks them against S3.
- `records` says which records the bundle holds: every record listed by a
  `records` object with `from_seq ≤ seq ≤ to_seq`, plus, when `pending` is
  true, records not yet checkpointed. `to_seq` may be `null`, meaning no upper
  bound: every `records` object from `from_seq` on. Every such record that still
  exists is in `records.jsonl`; a deleted one is accounted for by a disposal
  announcement. When `records` is absent, the range is every checkpoint in
  `checkpoints`, plus pending records.
- `keys` holds the Verifier keys: a presigned `ListObjectVersions` URL for
  the prefix `audit-checkpoints/keys/` (one page, no start key), and a
  presigned `GetObject` URL for each published key. Absent in exports made
  before records were signed; then no signature can be checked. It lists
  Verifier keys only, never the CLL checkpoint key.
- `cll` holds the stream's CLL checkpoints: presigned `ListObjectVersions`
  URLs for `prefix`, paged as `listing` is (page `i` starts after the key of
  seq `i × 500`, here ending in `.cbor`), a presigned `GetObject` URL for each
  CLL checkpoint Spellguard knows of, oldest first, and, in `checkpoint_key`,
  one for the CLL checkpoint key. Absent when the stream has no CLL checkpoints yet. It needs
  `keys`: the CLL checkpoint key is read through the keys listing.
- `management_key` holds a presigned `GetObject` URL for Management's audit
  key, which signs [Management capsules](#management-capsules). Absent
  before Management has published it. It needs `keys`: the key is read through
  the keys listing, and `keys.objects` never lists it.
- `selection` is present only in a [selection bundle](#selection-bundles). It
  says which records Spellguard chose. Absent or `null` means the bundle is not
  a selection. Any other value that is not a JSON object makes the manifest
  malformed.

Nothing in the manifest is trusted except the URLs' destination, which the
audit checker checks (below). A manifest too malformed to read (another `format`, a
missing field, a seq listed twice) stops verification with an error rather than
a finding.

### `records.jsonl`

One JSON object per line:

```json
{"id": "…", "checkpoint_seq": 7, "record": "<record text>", "checkpointed_record": "<record text>", "signed_record": "<signed record text>", "capsule": "<capsule text>", "capsule_envelope": "<hex>"}
```

- `record` is the record as it is in Spellguard's database now.
- `signed_record` is present when the record was signed: the exact text its
  Verifier signed.
- `capsule` and `capsule_envelope` are present when the Verifier stated the
  record as a capsule: the capsule's exact text, and its Producer Envelope's
  bytes as lowercase hex.
- `checkpoint_seq` is the checkpoint Spellguard says lists it, or `null` when
  it is not checkpointed yet.
- `checkpointed_record` is optional: the text Spellguard stored when it
  checkpointed the record, sent only when it differs from `record`. An audit checker
  uses it only if its SHA-256 matches the checkpoint, to show what changed.

### Selection bundles

A selection bundle holds the records about one change, a pull request or a
commit, rather than every record in a range of checkpoints. Spellguard chooses
them from its own index of which records are about which change. The bundle
has a third file, a summary that Spellguard writes and nobody signs.

Its manifest is a full manifest, with every checkpoint link, plus two things:

```json
{
  "records": {"from_seq": 1, "to_seq": 0, "pending": false},
  "selection": {"kind": "change", "repository": "acme/api", "pull_request": 7, "summary": "change.json"}
}
```

- `records` is the empty range. No checkpoint seq is at least 1 and at most 0,
  so the bundle claims to hold every record of no checkpoint, and no record it
  leaves out is reported missing.
- `selection` says what was selected. `kind` is `change` for a pull request
  (or GitLab merge request), with `pull_request` its number (or GitLab `iid`),
  or `commit` for one commit, with `sha` its SHA. `repository` is `owner/name`
  on GitHub or the full namespace path (`group/subgroup/project`) on GitLab.
  Optional `forge` (`"github"` or `"gitlab"`) and `host` (e.g. `"gitlab.com"`
  or a self-managed host) identify the code host; absent means GitHub on
  `github.com`. `summary` names the summary file, which an audit checker does
  not read.

An audit checker verifies a selection the way it verifies any bundle. It reads
every checkpoint from seq 1 and checks the chain. Each record the bundle holds
must match its checkpoint's leaf, and the checker checks its signature and
capsule. A record not yet checkpointed is pending.

What it cannot check is completeness. A checkpoint lists record ids and
hashes, not what a record is about, so nothing in S3 says which records belong
to a pull request. Spellguard could leave a record about the change out of the
selection, and the selection would still verify. When the manifest has
`selection`, the audit checker reports this once, as `selection`, information
only:

> This bundle holds a selection: Spellguard chose these records from its
> index. The audit checker verifies each record the bundle holds. It cannot
> show that no other record about this change exists.

An audit checker released before `selection` existed ignores the member. It
passes a valid selection bundle without that finding, so its report reads as
if the bundle were complete. A reader who sees no `selection` finding on a
selection bundle checks the audit checker's version first. An older
checker's clean result still covers only the records the bundle holds.

A reader who needs completeness for a time window exports the whole stream
from the lowest checkpoint the selection's records name. That export is a
range, so every record in it is accounted for.

## Verifying

An audit checker is given the bundle, a list of **allowed buckets**, the current time,
and optionally the checkpoint hashes it saved on earlier runs. Fetching uses
only the URLs in the manifest. It reports each finding below with its code.
Findings marked **fails** make the verification fail.

### 1. Check where the URLs go

The bucket must be in the allowed list; otherwise `bucket_not_allowed`
(**fails**, and verification stops). `prefix` must be
`audit-checkpoints/<generation>/<stream>/`. Every URL must be `https`, with host
exactly `<bucket>.s3.<region>.amazonaws.com`, port 443 or none, and no user
name or password. Listing URLs must have path `/`, the parameter `versions`,
exactly one `prefix` equal to `prefix`, and `key-marker` as described above
(none on page 0); they must not set `delimiter`, `version-id-marker` or
`encoding-type`. Other parameters (`max-keys`, the `X-Amz-*` signature
parameters, including `X-Amz-Security-Token`) are allowed. Checkpoint URLs must
have a path that, percent-decoded, is `/<prefix><seq as 12 digits>.json`. The
keys listing URL follows the listing rules with `prefix` exactly
`audit-checkpoints/keys/` and no `key-marker`; each key URL must have the path
`/audit-checkpoints/keys/<key id>.json`, where the key id is 16 lowercase hex
characters and equals the entry's `key_id`. When the manifest has `cll`, its
`log_id` must be `spellguard.audit/<generation>/<stream>/` (the log ids of the
stream's segments begin with it), its `prefix` must be
`audit-checkpoints/cll/<generation>/<stream>/`, and `keys` must be present.
Its listing URLs follow the listing rules for that prefix, with `key-marker`
the key of seq `i × 500` ending in `.cbor` on page `i` (none on page 0); its
checkpoint URLs must have the path `/<cll prefix><seq as 12 digits>.cbor`; and
its `checkpoint_key` URL follows the rule for a key URL. When the manifest has
`management_key`, `keys` must be present and its URL follows the rule for a
key URL. Any other URL is `url_mismatch`
(**fails**, and verification stops).

The production bucket is `spellguard-audit-checkpoints-prod` in
`us-east-1`. An audit checker allows only that bucket unless told otherwise.

### 2. List the stream

Fetch every listing page. A page that cannot be fetched, or answers with
anything but HTTP 200 (an expired link answers 403), stops verification with an
error. `key-marker` lists keys strictly after the marker. Collect each `Version`
and `DeleteMarker` (key, version id, last-modified time). Then:

- Coverage: each page except the last must be complete up to the next page's
  start key (`IsTruncated` false, or `NextKeyMarker` strictly past the next
  page's start: a page cut off at that very key may have left some of its
  versions unlisted, and the next page starts after it). The last page must not
  be truncated. Otherwise `listing_incomplete` (**fails**).
- Every key must be `<prefix><12 digits>.json`; otherwise `unexpected_key`
  (**fails**).
- Any delete marker: `delete_marker` (**fails**).
- Any key with more than one version: `extra_version` (**fails**). Compliance
  locks protect each version but do not stop someone adding a version on top.
- Seqs must run from 1 to the highest listed seq with no gap; each missing seq
  is `checkpoint_missing` (**fails**).

The **original version** of a checkpoint is its oldest listed version, and its
**upload time** is that version's `LastModified`. It comes from S3, and is the
time from which the checkpoint vouches for its records.

### 2b. Read the Verifier keys

Skip this step when the manifest has no `keys`. Otherwise fetch the keys
listing; failing that, or anything but HTTP 200, stops verification with an
error, as for the stream. A truncated keys listing is `listing_incomplete`
(**fails**), and any object under the prefix whose name is not
`<16 lowercase hex>.json` is `unexpected_key` (**fails**).

For each key in the manifest, the key is **trusted** only if all of these hold;
otherwise report `key_invalid` (**fails**) saying which:

- The listing shows its object with exactly one version and no delete marker.
- Reading it answers HTTP 200 with that version's `x-amz-version-id`, and
  `x-amz-object-lock-mode` `COMPLIANCE` with a retain-until date.
- The body is the key object described above, its `key_id` equals the name,
  and `key_id` is the first 16 hex characters of the SHA-256 of `public_key`
  (32 bytes, 64 hex characters).

A trusted key vouches for records from its upload time on.

When the manifest has `cll`, read its CLL checkpoint key the same way, from the
same keys listing: it is trusted only if the same rules hold, with `kind`
`cll-checkpoint-key`. Otherwise report `key_invalid` (**fails**).

When the manifest has `management_key`, read Management's audit key the same
way: it is trusted only if the same rules hold, with `kind`
`management-audit-key`. Otherwise report `key_invalid` (**fails**).

### 3. Read and chain the checkpoints

For every listed seq up to the highest seq in the manifest's `checkpoints`:

- No URL in the manifest for a listed seq: `checkpoint_not_exported`
  (**fails**). A seq in the manifest that S3 does not list is
  `checkpoint_missing` (**fails**).
- Fetch it. A failed fetch is `checkpoint_unreadable` (**fails**).
- The response's `x-amz-version-id` must equal the original version:
  `version_mismatch` (**fails**). A link without a `versionId` reads the newest
  version, so a version added on top also shows up here.
- `x-amz-object-lock-mode` must be `COMPLIANCE` and
  `x-amz-object-lock-retain-until-date` present: otherwise `not_locked`
  (**fails**).
- The body must parse and match the format above, with `generation`, `stream`
  and `seq` equal to the key's: otherwise `checkpoint_invalid` (**fails**).
- `previous_sha256` must equal the SHA-256 of the previous object (`null` for
  seq 1): otherwise `chain_broken` (**fails**).
- The manifest's `sha256`, `kind` and `leaf_count` must match the object:
  otherwise `ledger_mismatch` (**fails**; Spellguard's own record of its
  checkpoints has been changed).
- A record id in more than one `records` object: `duplicate_leaf` (**fails**).

Listed seqs above the manifest's highest are reported as
`checkpoints_beyond_export` (information only: export again to include them).

If the newest upload time is more than 25 hours before now, report
`stream_stale` (warning: checkpoints have stopped, so newer records are not
protected; existing ones still are).

Every `disposal` leaf must match the `records` leaf it names: the same SHA-256,
and `checkpoint_seq` equal to the seq that lists the record. A leaf that does
not, or that names a `records` checkpoint which does not list the record, is
`disposal_mismatch` (**fails**), whichever records the bundle holds.

### 3b. Check the CLL checkpoints

Skip this step when the manifest has no `cll`. Otherwise list the CLL prefix as
in step 2; a page that cannot be fetched, or that answers with anything but
HTTP 200, stops verification with an error. CLL checkpoints have findings of
their own, so a problem with one is never mistaken for one with the JSON object
of the same seq. Each of these is `cll_checkpoint_invalid` (**fails**), saying
which:

- a listing page not complete by step 2's coverage rule;
- a key that is not `<cll prefix><12 digits>.cbor`;
- a delete marker, or more than one version, on a listed CLL checkpoint.

Listed CLL seqs above the highest seq in the manifest's `checkpoints` are newer
than the export and are not read. A seq in the manifest that S3 does not list
is `cll_checkpoint_missing` (**fails**). For every other listed CLL seq, each of
these is `cll_checkpoint_invalid` (**fails**):

- no URL for it in the manifest;
- a failed fetch, a version other than the original, or no compliance lock
  with a retain-until date;
- it does not verify as a CLL checkpoint (the CLL draft's checks, including its
  Ed25519 signature under its own key), or is not signed by the trusted CLL
  checkpoint key;
- its log id is not `<cll log_id><first seq>`, where `first seq` is 12 digits
  naming a `records` object read in step 3 at or before the checkpoint's seq;
- its seq is not the seq of a `records` object read in step 3.

Then, for each CLL checkpoint that passed those checks, in seq order, build a
Merkle Mountain Range as the CLL draft does, appending the 32 bytes of each
leaf's SHA-256 from every `records` object from its segment's first seq through
its own seq, in seq order. It must have that MMR's size and root. Its previous
size and root must be the previous checkpoint's when the previous checkpoint
is in the same segment, and size 0 when it begins a segment. Otherwise it is
`cll_root_mismatch` (**fails**). If a `records` object in that range could not
be read, the checkpoint is not compared.

The segments must follow one another with no leaf left out. Take the CLL
checkpoints in seq order. The first must be in a segment that begins at the
stream's first `records` object. Each later one must be either in the same
segment as the one before it, or in a segment that begins at the first
`records` object after the one before it. Otherwise it is `cll_root_mismatch`
(**fails**), since records between them are in no log. A checkpoint that could
not be read or failed the checks above breaks this comparison at that point,
not twice.

`records` objects above the highest CLL seq are reported as `cll_pending`
(information only: Spellguard has not written their CLL checkpoints yet).

### 4. Compare with saved checkpoints

An audit checker should save the SHA-256 of every checkpoint it has verified, keyed by
bucket, generation and stream (`<bucket>/<generation>/<stream>`), and never
overwrite a saved hash. It saves only checkpoints with no finding of their own
(`delete_marker`, `extra_version`, `version_mismatch`, `not_locked`,
`checkpoint_invalid`, `chain_broken`, `ledger_mismatch`,
`saved_checkpoint_changed`). If saving fails, report `state_not_saved`
(warning).

- A saved seq whose object now has a different SHA-256:
  `saved_checkpoint_changed` (**fails**).
- A saved seq that is no longer listed: `saved_checkpoint_gone` (**fails**).
- Saved hashes for the same bucket and organization under a different
  generation: `stream_generation_changed` (warning). Expected after a database
  rebuild; otherwise treat it as a rewrite.

### 5. Check the records

Build a map of record id to (seq, SHA-256, upload time) from every `records`
object, and a map of record id to its disposal leaf from every `disposal`
object.

For each line of `records.jsonl`:

| Situation | Status | Code |
|---|---|---|
| `record` is not a JSON object whose `id` equals the line's `id` (no other check applies) | tampered | `record_invalid` (**fails**) |
| Listed in a checkpoint, and the SHA-256 of `record` matches | ok | |
| Listed in a checkpoint, and it does not match | tampered | `record_changed` (**fails**) |
| Not listed, and `checkpoint_seq` is null or above the highest uploaded seq | pending | |
| Not listed, and `checkpoint_seq` names an uploaded checkpoint (including one the audit checker could not read) | tampered | `record_unlisted` (**fails**) |
| Also announced as deleted | tampered | `disposed_but_present` (**fails**) |
| Another line has the same `id` (compared as UTF-8 text: an unpaired surrogate escape reads as U+FFFD) | tampered | `record_duplicated` (**fails**), on each such line: a second line could carry other values beside the first's valid signature, and which is genuine can't be told |

For `record_changed`, if `checkpointed_record` is present and its SHA-256
matches the checkpoint, show which top-level fields differ, with both values.

Then check each exported record's signature, pending ones included (skip a
`record_invalid` one). Its **signature state** is the first that applies:

| Situation | Signature | Status | Code |
|---|---|---|---|
| `verifier_signature` is not of the form `ed25519:<16 lowercase hex>:<128 lowercase hex>` | `unsigned` | unchanged | |
| No `signed_record` in the export | `invalid` | tampered | `signed_record_missing` (**fails**) |
| `signed_record` is not a JSON object with every field above, of the right type, and `format` 1, or its `key_id` differs from the one in `verifier_signature` | `invalid` | tampered | `signature_invalid` (**fails**) |
| The key is not in the manifest's `keys`, or is not trusted | `unverified` | unchanged | `signature_key_unknown` (warning) |
| The signature does not verify with the key | `invalid` | tampered | `signature_invalid` (**fails**) |
| A signed value differs from the record's | `invalid` | tampered | `signed_field_mismatch` (**fails**) |
| The signed `timestamp` is before the key's upload time | `unverified` | unchanged | `signature_predates_key` (warning) |
| Otherwise | `valid` | unchanged | |

For `signed_field_mismatch`, name each differing field with both values, the
record's first, as in `response_level is "allow", was signed as "block"`. A
record whose key is unknown cannot have its signature checked, so its signed
values are not compared either.

Then check each exported record's capsule, pending ones included (skip a
`record_invalid` one). Use a conforming implementation of the capsule draft for
its Class 1 verification and for the Producer Envelope; the audit checkers in
this package use Action State Group's reference libraries. Its **capsule
state** is the first that applies:

| Situation | Capsule | Status | Code |
|---|---|---|---|
| No `capsule` in the export | `none` | unchanged | |
| `capsule` is not a JSON object, or its Class 1 verification is not `ok` (which includes a `capsule_id` that does not recompute) | `invalid` | tampered | `capsule_invalid` (**fails**) |
| It does not hold exactly the members of [The capsule](#the-capsule) with their fixed values, or its `disposition` or `constraints` are not the ones its `ai.spellguard.audit_record` gives (for a `disposition` whose `approver` is `human`, by the rules of [Human approval capsules](#human-approval-capsules), which also require `event_type` `hitl.accepted` or `hitl.rejected` and `verifier_id` `management-worker`; for a Management statement, by the rules of [Management statements](#management-statements), which also refuse an `event_type` that starts with `hitl.`) | `invalid` | tampered | `capsule_invalid` (**fails**) |
| No `capsule_envelope`, or the envelope is not a valid Producer Envelope over the `capsule_id` | `invalid` | tampered | `capsule_signature_invalid` (**fails**) |
| The envelope's key is not the public key of a trusted key of the capsule's signer: Management's audit key when its `ai.spellguard.audit_record`'s `verifier_id` is `management-worker`, a Verifier key otherwise | `unverified` | unchanged | `capsule_key_unknown` (warning) |
| A value differs from the record's (below) | `invalid` | tampered | `capsule_field_mismatch` (**fails**) |
| The capsule's `timestamp` is before the key's upload time | `unverified` | unchanged | `capsule_predates_key` (warning) |
| Otherwise | `valid` | unchanged | |

The values compared: `action_id` with the record's `id`, `operator` with
`organization_id`, `developer` with `agent_id`, `timestamp` with `timestamp`
(as instants, to the millisecond), and each field of
`ai.spellguard.audit_record` with the record's, by the rules of the signed
record's table (`archive_sha256` is not compared). For a Management capsule,
the SHA-256 of the record's statement (`metadata.approval_statement` for a
person's decision, `metadata.statement` for every other) is also compared
with the capsule's `message_hash`, and a missing statement differs; the field
is named `metadata.approval_statement` or `metadata.statement`, with the
values `sha256 <hex>` (or `null` when the statement is missing). Name each differing
field with both values, the record's first, as for `signed_field_mismatch`;
the `ai.spellguard.audit_record` fields are named as they are in the record. A
capsule whose key is unknown is not compared.

A capsule's envelope key is a trusted key's when its key id (the first 16 hex
characters of the SHA-256 of the 32-byte key) is that key's and the bytes are
equal.

When the manifest has `selection`, report `selection` once, information only,
with the message in [Selection bundles](#selection-bundles). It names no
checkpoint and no record.

Then, for every leaf of every `records` object with `from_seq ≤ seq ≤ to_seq`
(or `from_seq ≤ seq` when `to_seq` is null) whose id has no line in
`records.jsonl`:

| Situation | Status | Code |
|---|---|---|
| Announced by a disposal leaf with the same SHA-256 and `checkpoint_seq` | deleted | (none; `record_deleted_unexplained`, **fails**, when the reason is `unattributed`) |
| Announced, but the SHA-256 or `checkpoint_seq` differs | tampered | `disposal_mismatch` (**fails**) |
| Not announced | missing | `record_missing` (**fails**) |

A deletion is announced in the first hourly run after it, so a record deleted in
the last hour shows as missing until then. Say so in the report, and suggest
verifying again after the next checkpoint. A record still missing then was
removed without notice.

### 6. Report

Report the stream (bucket, generation, organization), the checkpoints (count,
first and last upload time, earliest lock expiry), the count of records in each
status, the count of exported records by signature state and by capsule state,
each record's signature and capsule states, the CLL checkpoints when the
manifest has them (the log id, the count read, the highest seq, and that
checkpoint's MMR size and root), and every finding. Verification passes when
no finding **fails**.

A record whose capsule is `valid` was stated as that capsule by the Verifier
whose key signed its envelope, or, for a record Management wrote, by
Management, and is unchanged since: a capsule verifier holding only the
capsule, its envelope and that key reaches the same conclusion. For a record
Management wrote, the record's statement is also the one the capsule committed
to.

A record whose signature is `valid` was reported by that Verifier with the
signed values; the claim is "signed by the Verifier and unchanged since". An
`unsigned` record makes no claim about who wrote it.

For records that existed before checkpoints began, the claim is "unchanged since
its checkpoint was uploaded", and the report should give that time.

## Replaying a session

A **session** is the records sharing one `correlation_id`. A replay walks a
session's exported records in order and shows, for each, what was decided and
what can be checked about it. It does not re-run any policy: many policies ask
a model, so a different verdict would not prove tampering, nor the same verdict
integrity.

### Archive links

To check archived messages, an export made for a session carries presigned
links to each archived message object in the manifest:

```json
"archives": [{"archive_ref": "…", "url": "https://…"}]
```

The bytes need no trusted source: a signed record names the SHA-256 of its
archived object, so any bytes with that hash are the archived ones. An audit checker
fetches only `https` links, refuses redirects, and treats a link it cannot read
as unavailable.

For a sealed organization, the export also links each record's sealed
policy-checks object, by the record's id (see [Replaying sealed
archives](#replaying-sealed-archives)):

```json
"checks": [{"log_id": "…", "url": "https://…"}]
```

### Steps

1. Verify the bundle as above.
2. Take every exported record whose `correlation_id` equals the session's, in
   order of `timestamp` (as an instant), then `id`.
3. For each, report its time, agent, direction, sender and recipient, event
   type, `response_level`, its status and codes from verification, its
   signature state, and the checkpoint that lists it (seq and upload time).
4. Its **archive state** is the first that applies:

| Situation | Archive | Code |
|---|---|---|
| No `archive_ref` | `none` | |
| The signature is not `valid`, or its signed `archive_sha256` is `null` | `not_signed` | |
| No link for the `archive_ref`, or the link cannot be read (not HTTP 200) | `unavailable` | `archive_unavailable` (warning) |
| The object's SHA-256 equals the signed `archive_sha256` | `matches` | |
| Otherwise | `changed` | `archive_changed` (**fails**) |

An archived object may be gone because the organization's retention removed
it; `unavailable` says no more than that it could not be read. A replay passes
when the verification passes and no archive is `changed`.

### Replaying sealed archives

Given the organization's private keys, or its AWS KMS keys through an
unwrap command (see [Opening](#opening)), a replay also opens the archived
message of each record whose archive state is `matches` (so its signature is
valid and its object hashes to the signed `archive_sha256`), and checks that
the message it seals has the signed `message_hash` as its keyed commitment
(see [Sealed archives](#sealed-archives)). For a record a checkpoint lists,
this ties the checkpoint, the Verifier's signature, the archived object and
the message together, end to end. A pending record is opened and checked the
same way, but no checkpoint covers it yet.

The archived object is read strictly: a JSON object with no key repeated
(compared ignoring case, since some JSON readers match names that way and
others keep the last of two), whose `encryptedEnvelope` member, spelled
exactly so, is a string. Then:

- An envelope that is a JSON object (read the same strict way) whose
  `version`, spelled exactly so, is the integer `4` is sealed: it is opened
  under the rules of [Opening](#opening), with the record's signed
  `archive_ref`, the export's organization (the manifest's `stream`), and as
  trusted keys the ones given plus any keys the person names (a KMS key
  with its ARN).
- A v3 envelope (`version` 3, with a `nonce`, a `ciphertext` and a
  `wrappedDEK` holding `kms` and `management`, all strings), a v2 envelope (a
  string that is not JSON but is base64), or a v3 envelope stored as the
  object itself is an older format Spellguard can read: not sealed.
- Anything else is refused.

The record's **sealed state**:

| Situation | Sealed | Code |
|---|---|---|
| An older format | `not_sealed` | `sealed_not_sealed` (warning): Spellguard can read this message; expected only for records from before the organization sealed |
| Neither sealed nor an older format | `refused` | `sealed_refused` (**fails**): the Verifier signed an object Spellguard doesn't write |
| A recipient is neither a given key nor a named key id | `refused` | `sealed_untrusted_recipient` (**fails**): the message may be exposed to that key; the finding names each such key and its organization |
| It is sealed to none of the given keys | `not_opened` | `sealed_not_opened` (warning) |
| Any other refusal of the opening rules | `refused` | `sealed_refused` (**fails**): the Verifier signed an object that doesn't open |
| It opens, and the signed `message_hash` is its keyed commitment | `opened`, commitment `matches` | |
| It opens, and it isn't | `opened`, commitment `mismatch` | `sealed_commitment_mismatch` (**fails**) |

**Sealed policy checks.** A sealed organization's record may name a sealed
`policy-checks` object holding its full policy checks: its
`metadata.seal.checksSha256` is the lowercase hex SHA-256 of that object's
envelope text. That hash is covered by the record's checkpoint, not by the
Verifier's signature (whose fields are fixed); for a pending record it is only
what the export says. A keyed replay reads the object through the export's
`checks` link for the record's id, takes its envelope the way it takes an
archived message's, and opens it under the rules of [Opening](#opening), with
the hash as the envelope hash of step 0, kind `policy-checks`, the record's
`id` as its `record`, and the export's organization, which must be the only
organization in its header: a record's checks are sealed for its own
organization alone. Its **checks state**:

| Situation | Checks | Code |
|---|---|---|
| No `checks` link for the record, or the link can't be read | `unavailable` | `sealed_checks_unavailable` (warning) |
| The object isn't a sealed envelope, or its envelope doesn't hash to `checksSha256` | `changed` | `sealed_checks_changed` (**fails**) |
| It is sealed to none of the given keys | `not_opened` | `sealed_checks_not_opened` (warning) |
| A recipient isn't trusted, the key holder couldn't unwrap it, it is sealed for another organization too, or any other refusal | `refused` | `sealed_checks_refused` (**fails**) |
| It opens | `opened` | |

A record that names no `checksSha256` has no checks state.

A keyed replay passes when the verification passes and none of its own
findings fails. The keys never leave the machine that runs the replay, and an
opened message or set of checks goes into the report only when asked for; a
text report then prints it with control characters escaped. A replay may read
and open several records at once (each open may be a call to a key holder
such as KMS); it reports them in the order above.

## Sealed archives

An organization in sealed mode has its archived messages, and the other
content Spellguard would otherwise keep readable, sealed to keys only it
holds: X25519 key files, and RSA keys in the organization's own AWS KMS.
Spellguard stores them and cannot open them. This section is enough to write
your own opener; `go/sealed` is the reference one, and
`testdata/sealed-v4/` holds vectors it and the TypeScript package
(`@spellguard/sealed-archive`, which the Verifier seals with) both pass.

### The object

The archived object is the usual wrapper (`{ messageId, encryptedEnvelope,
... }`), and its `encryptedEnvelope` is a JSON text (S3-stored `policy-checks`
and `commitment-key` objects use the same wrapper; Postgres-stored `a2a-task`,
`a2a-message`, and `commitment-key` objects in row metadata store the raw
envelope text itself):

```json
{
  "version": 4,
  "header": "<header JSON text>",
  "recipients": [
    { "kid": "<64 hex>", "enc": "<base64>", "ct": "<base64>" },
    { "kid": "<64 hex>", "ct": "<base64>" }
  ],
  "ciphertext": "<base64>"
}
```

`header` is itself a JSON text, stored verbatim: its exact UTF-8 bytes are
the additional authenticated data below. Parse it for its fields; never
re-serialize it.

| Header field | Meaning |
|---|---|
| `format` | `spellguard-archive-v4` |
| `kind` | what the object holds, below |
| `suite` | `{"kem": 32, "kdf": 1, "aead": 2}`: RFC 9180 DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-256-GCM |
| `record` | what the object is stored under, by kind (below) |
| `organizations` | the sealed organizations it was sealed for |
| `recipients` | each key it was sealed to, whose it is, and its type (below) |
| `keySets` | `[{org, version}]`: each organization's key-set version |
| `nonce` | base64, 12 bytes; every kind but `commitment-key` |
| `padding` | `padme-256`; every kind but `commitment-key` |
| `keyCommitment` | 64 hex |
| `commitment` | `hmac-sha256` |
| `sealedAt` | when it was sealed |

The kinds, and what each one's `record` is:

| `kind` | Holds | `record` | Bound by |
|---|---|---|---|
| `archive` | a sealed message | the archive ref (the message id) | its keyed commitment (the row's `message_hash`) |
| `commitment-key` | only a commitment key, for a record with no archived message | the commitment's message id | its keyed commitment |
| `policy-checks` | an audit row's full policy checks | the row's id | its `kind`, `record` and the object's SHA-256, which its store keeps |
| `a2a-task` | an A2A task's content: its metadata (the instruction included), result payload, artifact URL, artifacts and diagnostics | the task id | the same |
| `a2a-message` | one A2A task thread record: a message, a progress note or the terminal notice | the thread record's id | the same |

Each header recipient has a `type`:

| `type` | Header recipient | Envelope wrap | `kid` |
|---|---|---|---|
| `x25519` (a key file) | `{kid, org, type}` | `{kid, enc, ct}`: `enc` 32 bytes, `ct` 48 | lowercase hex SHA-256 of the raw 32-byte public key |
| `aws-kms-rsa` (an AWS KMS key) | `{kid, org, type, keyArn}` | `{kid, ct}`: `ct` 512 bytes | lowercase hex SHA-256 of the key's canonical DER SubjectPublicKeyInfo |

`keyArn` is a full KMS key ARN in the commercial partition,
`arn:aws:kms:<region>:<12-digit account>:key/<key id>`, the key id a
lowercase UUID or `mrk-` and 32 lowercase hex; an alias or a bare key id is
an error. An opener checks this shape, not a list of regions.

Base64 is standard, padded and canonical. Every kind but `commitment-key`
has a `ciphertext`; a `commitment-key` object has none of `nonce`,
`padding` and `ciphertext`. Every object's field names are exactly the ones
listed, in that case, each once: an unknown, repeated or differently cased
field is an error (many JSON decoders silently keep the last of two, or match
names in any case). There is no `null` anywhere, and every number
(`version`, the suite ids, a key set's `version`) is a non-negative integer
of at most 2^53 − 1 written plainly: no sign, fraction or exponent, so `4.0`
and `4e0` are errors. Every string field is non-empty. Every wrap must
decode at its type's lengths, not only the one you open. There are 1 to 16
recipients, every one belongs to an organization in `organizations`, every
organization has at least one recipient, and `keySets` names each
organization exactly once.

**Padding.** The sealed bytes are followed by one `0x80` byte and then
zero bytes, up to the length `PADMÉ(max(L + 1, 256))` for a message of `L`
bytes. `PADMÉ(x)`, for `x ≥ 2`, with `E = floor(log2 x)` and
`S = floor(log2 E) + 1`, rounds `x` up to a multiple of `2^(E − S)`. Every
object with a payload is at least 256 bytes and its size reveals little of
what it holds.

**Wraps.** Each recipient's wrap seals the object's 32-byte `master`:

- `x25519`: RFC 9180 base mode, single shot, `info` =
  `spellguard-archive-v4 wrap`, `aad` = the header bytes.
- `aws-kms-rsa`: RSAES-OAEP with SHA-256 and MGF1-SHA-256, empty label (AWS
  KMS's `RSAES_OAEP_SHA_256`), of the 64 bytes `master ‖ SHA-256(header
  bytes)`, to a 4096-bit key. RSA-OAEP has no associated data and KMS takes
  none for an asymmetric key, so the header's hash is in the plaintext.

**AWS KMS keys.** A KMS recipient's public key is an rsaEncryption
SubjectPublicKeyInfo with a 4096-bit modulus and exponent 65537, accepted
only in its exact canonical DER encoding: re-encode the parsed key (NULL
algorithm parameters, minimal lengths and integers) and compare bytes, so one
key has one id. Checked in this order, each with its own code: `malformed`,
`not_rsa`, `wrong_modulus_size`, `wrong_exponent`, `non_canonical`. A key
whose private half is published (this repository's test key) is refused as a
recipient (`published_key`); the vectors' `rsaKeyChecks` cover each code.

### Opening

With the organization's id, the kind and record you expect, the keys you
trust, and a key you hold (a key file, or a KMS key you can call
`kms:Decrypt` on):

0. If you hold the object's SHA-256 (a `policy-checks`, `a2a-task` or
   `a2a-message` object's store keeps it), the exact envelope text must hash
   to it (`envelope_mismatch`). Check this before anything else.
1. The text must be a JSON object whose member named exactly `version` is
   the number 4 (as JSON.parse reads it, so a later duplicate wins). Anything
   else, including a v2 or v3 archive or a `Version` member, is not a sealed
   record (`not_sealed`); do not try another format. Then read the envelope
   under the rules above (a 4 written `4.0` or `4e0` is `malformed`), and
   decode every wrap and the `ciphertext` now, so a malformed one is refused
   before any key is used.
2. Parse the header under the rules above, checking every field name and
   JSON type, nested objects included, before any value (a misnamed or
   mistyped field is `malformed` even when the format is also unknown).
   `format`, `suite`, `padding` and `commitment` must be exactly the values
   above. An unknown `kind` or recipient `type` is `unsupported`. Use your
   own suite constants, never values read from the header.
3. `kind` must be what you expect, `record` the one you asked for, and your
   organization must be in `organizations`.
4. The header's recipient ids must be unique and equal, as a set, the
   envelope's `recipients[].kid`, and each wrap must have its recipient
   type's shape (an `x25519` wrap has an `enc`, an `aws-kms-rsa` wrap none).
   Every recipient must be a key you trust: a trusted key is `{kid, type}`,
   and for a KMS key `{kid, type, keyArn}`, so a KMS key is trusted only
   with the ARN it was registered with. Refuse otherwise, before any
   private-key operation or KMS call: a key you don't know could be one you
   didn't authorize.
5. Unwrap `master` with your key's wrap:
   - `x25519`: RFC 9180 base mode, single shot, `info` =
     `spellguard-archive-v4 wrap`, `aad` = the header bytes, `enc` and `ct`
     from the wrap. The result is the 32-byte `master`.
   - `aws-kms-rsa`: decrypt `ct` with the key, calling `kms:Decrypt` only on
     the ARN you trust for that key id (never one taken from the record
     alone), and check KMS's answer names that ARN as its `KeyId`. The result
     must be exactly 64 bytes (`unwrap_failed`), and its last 32 must equal
     SHA-256 of the header bytes, compared in constant time
     (`wrap_header_mismatch`). The first 32 are `master`.

   If you hold several of the record's keys and KMS can't decrypt with one
   (it is disabled, the role is refused, it is a counterparty's key you can't
   reach), try the next, and report that first failure (`unwrap_failed`) only
   if none opens. A wrong answer is final instead: KMS refusing the wrap as
   not made for the key (`InvalidCiphertextException`), an answer naming
   another key, an answer that is the wrong length or for another header, and
   a key commitment that doesn't match (step 7). They say the record or the
   answer is wrong, not that the key was out of reach, and another key opening
   the record must not hide that.
6. `PRK = HKDF-Extract(salt = "spellguard-archive-v4", IKM = master)`, then
   with HKDF-Expand and 32 bytes each: `aead-key`, `key-commitment`,
   `record-commitment`.
7. The hex of the `key-commitment` key must equal `keyCommitment` (compare in
   constant time).
8. For every kind but `commitment-key`, decrypt `ciphertext` with
   AES-256-GCM: the `aead-key`, `nonce`, and the header bytes as AAD. Remove
   the padding: strip trailing zero bytes, then one `0x80`, and check the
   decrypted length is the padded length for what remains. The result is
   what was sealed.
9. For an `archive` or a `commitment-key` object, the record's
   `message_hash` is `HMAC-SHA256(record-commitment key, B)`, in hex, where
   `B` is the archived message's bytes (unpadded) for an `archive`, or the
   content the record committed to (for example a prompt you hold) for a
   `commitment-key` object. Only someone who can open the record can check
   it; nobody can test a guess against the hash. The other kinds have no
   commitment: step 0 binds them.

**KMS from the audit checker.** The checker has no AWS dependency. Name each
KMS key with `--trust-key ID=KEY_ARN` and give `--unwrap-command PROGRAM`:
for each wrap it runs `PROGRAM KEY_ARN` with the 512-byte wrap on standard
input, and wants exactly the 64-byte result on standard output, exit status
0, within 30 seconds. A record sealed to several named KMS keys is tried with
each in turn while the program fails (a non-zero exit or the timeout: step
5); a program that exits 0 with anything but 64 bytes answered wrongly, which
is final. With the AWS CLI and the key's
reader role:

```sh
#!/bin/sh
# unwrap.sh KEY_ARN < wrap > plaintext
set -eu
wrap=$(mktemp); trap 'rm -f "$wrap"' EXIT
cat > "$wrap"
aws kms decrypt --key-id "$1" --encryption-algorithm RSAES_OAEP_SHA_256 \
  --ciphertext-blob "fileb://$wrap" --query '[KeyId,Plaintext]' --output text |
{
  IFS="$(printf '\t')" read -r key plaintext
  [ "$key" = "$1" ] || { echo "KMS answered for $key" >&2; exit 1; }
  printf '%s' "$plaintext" | base64 -d
}
```

**Origin.** RFC 9180 base mode authenticates no sender, and anyone with a
KMS key's public key can wrap to it: anyone with the public keys can build a
record that opens. Opening proves what a record says and that it was sealed
to you, not who wrote it, and not that every other listed recipient can open
it: you can check only your own wrap. Take the archive ref in step 3 from the
signed record, not from whoever served the envelope; an opener that takes
both from one source proves only that the source was consistent. The
record's Verifier signature (see [Signed records](#signed-records)) covers
the archived object's SHA-256 and its `message_hash`; a record opened from an
object whose SHA-256 matches a valid signature is the one the Verifier
sealed.

### Disclosure to support

An owner can disclose one sealed `archive` record, sealed for their
organization alone, to Spellguard support. The owner opens the record, with
a key file or a KMS key, and seals its 32-byte `master` with the same HPKE
suite, base mode, to the support public key:

- `info` = `spellguard-archive-v4 disclosure`;
- `aad` = `frame(x)` for each of, in order: `spellguard-disclosure-v1`, the
  organization id, the log id, the disclosure id, the lowercase hex SHA-256 of
  the exact envelope text, the owner key id (the id of the key that opened
  the record, a KMS key's included), the support key id, the expiry.
  `frame(x)` is the 4-byte big-endian length of `x`'s UTF-8 bytes, then those
  bytes. Ids are lowercase canonical text. The expiry is RFC 3339 in UTC with
  exactly three fractional digits (`2027-01-01T00:00:00.000Z`).
- The wrap is `enc` (32 bytes) and `ct` (48 bytes), base64.

A disclosure can also cover the row's `policy-checks` object. The owner
opens it with the same key and seals its own `master` the same way, with
`aad` = the record wrap's frames followed by `frame("policy-checks")` and
`frame(` the lowercase hex SHA-256 of the checks object's exact envelope
text `)`. The disclosure then carries that hash too
(`checks_envelope_sha256`); it isn't in the record wrap's AAD, so a
record-only disclosure is unchanged.

To open a disclosure, support:

1. Checks the envelope text hashes to the disclosure's envelope hash, then
   parses it under the rules above. It must be an `archive`, its `record` the
   archive ref expected, its `organizations` exactly the disclosing
   organization, and the owner key one of that organization's recipients.
2. Checks the expiry is still in the future.
3. Opens the wrap with the support private key and the AAD above, which
   yields `master`.
4. Finishes as in opening steps 6 to 9: the key commitment, the payload and
   the keyed commitment.
5. When the disclosure carries a checks hash, needs the checks object
   (`checks_missing` without it) and its wrap: the object must hash to that
   hash, be a `policy-checks` object for the row, sealed for the disclosing
   organization alone with the owner key among its recipients, and its wrap
   opens only under its own AAD. Checks given for a disclosure without a
   checks hash are refused.

The trusted-recipient check of step 4 doesn't apply: support is not a
recipient. The vectors are `disclosure` (a key file), `disclosureKms` (a KMS
key), `disclosureWithChecks` and `disclosureNegative` in `vectors.json`.

## Test vectors

`testdata/scenarios/` holds example bundles with the S3 state an audit checker
would read and the expected outcome of each; `testdata/s3-xml/` holds real
`ListObjectVersions` responses from an Object Lock bucket. See
`testdata/README.md`.

`testdata/aac-vectors/` holds the capsule draft's own conformance vectors,
copied from its source repository at a fixed commit. Both audit checkers run
every capsule and Producer Envelope vector through the checks they use for
capsules, and must reach each vector's expected result.
