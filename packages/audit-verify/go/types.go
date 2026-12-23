// SPDX-License-Identifier: Apache-2.0

// Package auditverify verifies a Spellguard audit export against its
// checkpoints in S3 Object Lock. The format and every check are described in
// SPEC.md at the root of this package's directory; this code follows it
// section by section, as does the TypeScript implementation beside it.
package auditverify

import (
	"bytes"
	"encoding/json"
)

// Format is the only checkpoint, record and bundle format this package reads.
const Format = 1

// ProductionBucket is the only bucket a verifier allows unless told otherwise.
const ProductionBucket = "spellguard-audit-checkpoints-prod"

// ListPageSeqs is the stride of the listing pages: page i starts after the key
// of seq i × ListPageSeqs.
const ListPageSeqs = 500

// KeysPrefix is where Verifier audit signing keys are published.
const KeysPrefix = "audit-checkpoints/keys/"

// ManifestKey is one published Verifier key, with a presigned link to read it.
type ManifestKey struct {
	KeyID string `json:"key_id"`
	URL   string `json:"url"`
}

// ManifestKeys lists the Verifier keys: a listing of KeysPrefix and a link to
// each key object.
type ManifestKeys struct {
	Listing string        `json:"listing"`
	Objects []ManifestKey `json:"objects"`
}

// ManifestCheckpoint is Spellguard's claim about one uploaded checkpoint, with
// a presigned link to read it.
type ManifestCheckpoint struct {
	Seq       int64  `json:"seq"`
	Kind      string `json:"kind"`
	WrittenAt string `json:"written_at"`
	LeafCount int64  `json:"leaf_count"`
	SHA256    string `json:"sha256"`
	URL       string `json:"url"`
}

// RecordsRange says which records a bundle holds. A nil ToSeq means no upper
// bound.
type RecordsRange struct {
	FromSeq int64  `json:"from_seq"`
	ToSeq   *int64 `json:"to_seq"`
	Pending bool   `json:"pending"`
}

// Manifest is manifest.json.
type Manifest struct {
	Format       int                  `json:"format"`
	ExportedAt   string               `json:"exported_at"`
	Bucket       string               `json:"bucket"`
	Region       string               `json:"region"`
	Generation   string               `json:"generation"`
	Stream       string               `json:"stream"`
	Prefix       string               `json:"prefix"`
	URLsExpireAt string               `json:"urls_expire_at"`
	Listing      []string             `json:"listing"`
	Checkpoints  []ManifestCheckpoint `json:"checkpoints"`
	// Records is absent in older bundles: every checkpoint in Checkpoints,
	// plus pending records.
	Records *RecordsRange `json:"records,omitempty"`
	// Keys is absent in bundles exported before records were signed.
	Keys *ManifestKeys `json:"keys,omitempty"`
	// Archives links archived message objects, for replaying a session.
	Archives []ManifestArchive `json:"archives,omitempty"`
	// Checks links the session's sealed policy-checks objects, by log id,
	// for replaying a session with the organization's keys.
	Checks []ManifestChecks `json:"checks,omitempty"`
	// CLL holds the stream's CLL checkpoints; absent before it has any.
	CLL *ManifestCLL `json:"cll,omitempty"`
	// ManagementKey is Management's audit key, which signs human approval
	// capsules; read through the keys listing. Absent before it is published.
	ManagementKey *ManifestKey `json:"management_key,omitempty"`
	// Selection is present when the bundle holds a selection of records
	// rather than a range (SPEC.md, "Selection bundles"), such as
	// {"kind":"change","repository":"acme/api","pull_request":7,
	// "summary":"change.json"}. The checker reads only that it is there.
	// Absent or null means no selection; any other value that is not a JSON
	// object makes the manifest malformed.
	Selection json.RawMessage `json:"selection,omitempty"`
}

// HasSelection reports whether the manifest names a selection.
func (m *Manifest) HasSelection() bool {
	raw := bytes.TrimSpace(m.Selection)
	return len(raw) > 0 && !bytes.Equal(raw, []byte("null"))
}

// ManifestCLL lists a stream's CLL checkpoints: listings of Prefix, paged as
// the stream's listing is, a link to each CLL checkpoint, and one to the CLL
// checkpoint key, which is read through the keys listing.
type ManifestCLL struct {
	// LogID is what the log id of each of the stream's segments begins with.
	LogID         string                  `json:"log_id"`
	Prefix        string                  `json:"prefix"`
	Listing       []string                `json:"listing"`
	Checkpoints   []ManifestCLLCheckpoint `json:"checkpoints"`
	CheckpointKey ManifestKey             `json:"checkpoint_key"`
}

// ManifestCLLCheckpoint is a link to one CLL checkpoint.
type ManifestCLLCheckpoint struct {
	Seq int64  `json:"seq"`
	URL string `json:"url"`
}

// ManifestArchive is a link to one archived message object.
type ManifestArchive struct {
	ArchiveRef string `json:"archive_ref"`
	URL        string `json:"url"`
}

// ManifestChecks links one record's sealed policy-checks object.
type ManifestChecks struct {
	LogID string `json:"log_id"`
	URL   string `json:"url"`
}

// ExportedRecord is one line of records.jsonl.
type ExportedRecord struct {
	ID                 string  `json:"id"`
	CheckpointSeq      *int64  `json:"checkpoint_seq"`
	Record             string  `json:"record"`
	CheckpointedRecord *string `json:"checkpointed_record,omitempty"`
	// SignedRecord is the exact text the Verifier signed, for signed records.
	SignedRecord *string `json:"signed_record,omitempty"`
	// Capsule is the record as an Agent Action Capsule, exact text.
	Capsule *string `json:"capsule,omitempty"`
	// CapsuleEnvelope is the capsule's Producer Envelope, lowercase hex.
	CapsuleEnvelope *string `json:"capsule_envelope,omitempty"`
}

// Bundle is an export: the manifest and the records.
type Bundle struct {
	Manifest Manifest
	Records  []ExportedRecord
}

// SavedStream is what a verifier remembers about a stream between runs.
type SavedStream struct {
	Bucket     string `json:"bucket"`
	Generation string `json:"generation"`
	Stream     string `json:"stream"`
	// Checkpoints maps seq, as a decimal string, to the object's SHA-256.
	Checkpoints map[string]string `json:"checkpoints"`
	VerifiedAt  string            `json:"verified_at"`
}

// Finding codes, exactly as named in SPEC.md.
const (
	CodeBucketNotAllowed         = "bucket_not_allowed"
	CodeURLMismatch              = "url_mismatch"
	CodeListingIncomplete        = "listing_incomplete"
	CodeUnexpectedKey            = "unexpected_key"
	CodeDeleteMarker             = "delete_marker"
	CodeExtraVersion             = "extra_version"
	CodeCheckpointMissing        = "checkpoint_missing"
	CodeCheckpointNotExported    = "checkpoint_not_exported"
	CodeCheckpointUnreadable     = "checkpoint_unreadable"
	CodeVersionMismatch          = "version_mismatch"
	CodeNotLocked                = "not_locked"
	CodeCheckpointInvalid        = "checkpoint_invalid"
	CodeChainBroken              = "chain_broken"
	CodeLedgerMismatch           = "ledger_mismatch"
	CodeDuplicateLeaf            = "duplicate_leaf"
	CodeCheckpointsBeyondExport  = "checkpoints_beyond_export"
	CodeStreamStale              = "stream_stale"
	CodeSavedCheckpointChanged   = "saved_checkpoint_changed"
	CodeSavedCheckpointGone      = "saved_checkpoint_gone"
	CodeStreamGenerationChanged  = "stream_generation_changed"
	CodeStateNotSaved            = "state_not_saved"
	CodeRecordInvalid            = "record_invalid"
	CodeRecordChanged            = "record_changed"
	CodeRecordUnlisted           = "record_unlisted"
	CodeRecordDuplicated         = "record_duplicated"
	CodeDisposedButPresent       = "disposed_but_present"
	CodeRecordDeletedUnexplained = "record_deleted_unexplained"
	CodeDisposalMismatch         = "disposal_mismatch"
	CodeRecordMissing            = "record_missing"
	CodeKeyInvalid               = "key_invalid"
	CodeSignedRecordMissing      = "signed_record_missing"
	CodeSignatureInvalid         = "signature_invalid"
	CodeSignedFieldMismatch      = "signed_field_mismatch"
	CodeSignatureKeyUnknown      = "signature_key_unknown"
	CodeSignaturePredatesKey     = "signature_predates_key"
	CodeArchiveUnavailable       = "archive_unavailable"
	CodeArchiveChanged           = "archive_changed"
	CodeCapsuleInvalid           = "capsule_invalid"
	CodeCapsuleSignatureInvalid  = "capsule_signature_invalid"
	CodeCapsuleKeyUnknown        = "capsule_key_unknown"
	CodeCapsuleFieldMismatch     = "capsule_field_mismatch"
	CodeCapsulePredatesKey       = "capsule_predates_key"
	CodeCLLCheckpointMissing     = "cll_checkpoint_missing"
	CodeCLLCheckpointInvalid     = "cll_checkpoint_invalid"
	CodeCLLRootMismatch          = "cll_root_mismatch"
	CodeCLLPending               = "cll_pending"
	CodeSelection                = "selection"
	// Replaying with the organization's keys (SPEC.md, "Replaying sealed
	// archives").
	CodeSealedNotOpened          = "sealed_not_opened"
	CodeSealedNotSealed          = "sealed_not_sealed"
	CodeSealedUntrustedRecipient = "sealed_untrusted_recipient"
	CodeSealedRefused            = "sealed_refused"
	CodeSealedCommitmentMismatch = "sealed_commitment_mismatch"
	// A record's sealed policy checks (SPEC.md, "Replaying sealed
	// archives").
	CodeSealedChecksChanged     = "sealed_checks_changed"
	CodeSealedChecksUnavailable = "sealed_checks_unavailable"
	CodeSealedChecksNotOpened   = "sealed_checks_not_opened"
	CodeSealedChecksRefused     = "sealed_checks_refused"
)

// SelectionMessage is the selection finding's message: a selection verifies
// record by record, and nothing shows that it holds every record about the
// change.
const SelectionMessage = "This bundle holds a selection: Spellguard chose these records from its index. The audit checker verifies each record the bundle holds. It cannot show that no other record about this change exists."

// Signature states of an exported record.
const (
	SignatureValid      = "valid"
	SignatureUnsigned   = "unsigned"
	SignatureUnverified = "unverified"
	SignatureInvalid    = "invalid"
)

// Capsule states of an exported record.
const (
	CapsuleValid      = "valid"
	CapsuleNone       = "none"
	CapsuleUnverified = "unverified"
	CapsuleInvalid    = "invalid"
)

// Severities.
const (
	SeverityFail    = "fail"
	SeverityWarning = "warning"
	SeverityInfo    = "info"
)

// Record statuses.
const (
	StatusOK       = "ok"
	StatusPending  = "pending"
	StatusDeleted  = "deleted"
	StatusMissing  = "missing"
	StatusTampered = "tampered"
)

// Finding is one result of a check. Verification passes when no finding fails.
type Finding struct {
	Code     string  `json:"code"`
	Fails    bool    `json:"fails"`
	Severity string  `json:"severity"`
	Seq      *int64  `json:"seq"`
	RecordID *string `json:"record_id"`
	// KeyID names the Verifier key a key finding is about.
	KeyID   *string `json:"key_id,omitempty"`
	Message string  `json:"message"`
}

// FieldDiff is one top-level field that changed after its checkpoint.
type FieldDiff struct {
	Field string          `json:"field"`
	Now   json.RawMessage `json:"now"`
	Was   json.RawMessage `json:"was"`
}

// RecordResult is the outcome for one record.
type RecordResult struct {
	ID         string  `json:"id"`
	Status     string  `json:"status"`
	Seq        *int64  `json:"seq"`
	UploadedAt *string `json:"uploaded_at"`
	// Record is the exported record text; absent for deleted and missing ones.
	Record json.RawMessage `json:"record,omitempty"`
	Reason string          `json:"reason,omitempty"`
	Diff   []FieldDiff     `json:"diff,omitempty"`
	// Signature is the record's signature state; empty for deleted, missing
	// and invalid records.
	Signature string `json:"signature,omitempty"`
	// SignedBy is the key id of a signed record.
	SignedBy *string `json:"signed_by,omitempty"`
	// SignedDiff lists signed fields whose value differs from the record's:
	// Now is the record's value, Was the signed one.
	SignedDiff []FieldDiff `json:"signed_diff,omitempty"`
	// Capsule is the record's capsule state; empty for deleted, missing and
	// invalid records.
	Capsule   string  `json:"capsule,omitempty"`
	CapsuleID *string `json:"capsule_id,omitempty"`
	// CapsuleDiff lists stated values that differ from the record's: Now is
	// the record's value, Was the capsule's.
	CapsuleDiff []FieldDiff `json:"capsule_diff,omitempty"`
	Codes       []string    `json:"codes"`
}

// ReportStream names the stream that was verified.
type ReportStream struct {
	Bucket       string `json:"bucket"`
	Region       string `json:"region"`
	Generation   string `json:"generation"`
	Organization string `json:"organization"`
}

// KindCounts counts the checkpoints read, by kind.
type KindCounts struct {
	Records   int `json:"records"`
	Disposal  int `json:"disposal"`
	Heartbeat int `json:"heartbeat"`
}

// CheckpointSummary describes the stream's checkpoints. Times come from S3.
type CheckpointSummary struct {
	Count              int        `json:"count"`
	FirstUploadedAt    *string    `json:"first_uploaded_at"`
	LastUploadedAt     *string    `json:"last_uploaded_at"`
	EarliestLockExpiry *string    `json:"earliest_lock_expiry"`
	ByKind             KindCounts `json:"by_kind"`
}

// Counts counts records by status.
type Counts struct {
	OK       int `json:"ok"`
	Pending  int `json:"pending"`
	Deleted  int `json:"deleted"`
	Missing  int `json:"missing"`
	Tampered int `json:"tampered"`
}

// SignatureCounts counts exported records by signature state.
type SignatureCounts struct {
	Valid      int `json:"valid"`
	Unsigned   int `json:"unsigned"`
	Unverified int `json:"unverified"`
	Invalid    int `json:"invalid"`
}

// CapsuleCounts counts exported records by capsule state.
type CapsuleCounts struct {
	Valid      int `json:"valid"`
	None       int `json:"none"`
	Unverified int `json:"unverified"`
	Invalid    int `json:"invalid"`
}

// CLLReport describes the CLL checkpoints read.
type CLLReport struct {
	LogID string `json:"log_id"`
	// Count is the number of CLL checkpoints read and verified.
	Count int `json:"count"`
	// LastSeq is the highest of them, with its MMR size (in decimal) and root.
	LastSeq *int64  `json:"last_seq"`
	MMRSize *string `json:"mmr_size"`
	Root    *string `json:"root"`
}

// Report is the result of Verify. It marshals to the same JSON as the
// TypeScript implementation's report.
type Report struct {
	OK          bool              `json:"ok"`
	Stream      ReportStream      `json:"stream"`
	Checkpoints CheckpointSummary `json:"checkpoints"`
	Counts      Counts            `json:"counts"`
	Signatures  SignatureCounts   `json:"signatures"`
	Capsules    CapsuleCounts     `json:"capsules"`
	// CLL is nil when the export has no CLL checkpoints.
	CLL      *CLLReport     `json:"cll"`
	Records  []RecordResult `json:"records"`
	Findings []Finding      `json:"findings"`
}
