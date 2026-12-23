// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/spellguard/audit-verify/sealed"
)

// Archive states of a replayed record (SPEC.md, "Replaying a session").
const (
	ArchiveNone        = "none"
	ArchiveNotSigned   = "not_signed"
	ArchiveUnavailable = "unavailable"
	ArchiveMatches     = "matches"
	ArchiveChanged     = "changed"
)

// ReplayRecord is one record of a replayed session.
type ReplayRecord struct {
	ID            string   `json:"id"`
	Timestamp     string   `json:"timestamp"`
	AgentID       string   `json:"agent_id"`
	Direction     string   `json:"direction"`
	SenderID      string   `json:"sender_id"`
	RecipientID   string   `json:"recipient_id"`
	EventType     string   `json:"event_type"`
	ResponseLevel string   `json:"response_level"`
	Status        string   `json:"status"`
	Codes         []string `json:"codes"`
	Signature     string   `json:"signature"`
	Seq           *int64   `json:"seq"`
	UploadedAt    *string  `json:"uploaded_at"`
	ArchiveRef    *string  `json:"archive_ref"`
	Archive       string   `json:"archive"`
	// Sealed is set when the replay had keys and the archived object (whose
	// hash matches what the Verifier signed) is a sealed v4 record.
	Sealed *ReplaySealed `json:"sealed,omitempty"`
	// Checks is set when the replay had keys and the record names a sealed
	// policy-checks object (metadata.seal.checksSha256).
	Checks *ReplayChecks `json:"checks,omitempty"`
}

// States of a replayed record's sealed policy checks (SPEC.md, "Replaying
// sealed archives").
const (
	ChecksOpened      = "opened"
	ChecksNotOpened   = "not_opened"
	ChecksRefused     = "refused"
	ChecksChanged     = "changed"
	ChecksUnavailable = "unavailable"
)

// ReplayChecks is what checking a record's sealed policy checks found.
type ReplayChecks struct {
	State string `json:"state"`
	// Code is the opener's refusal code when they didn't open.
	Code string `json:"code,omitempty"`
	// OpenedWith is the key id that opened them.
	OpenedWith string `json:"opened_with,omitempty"`
	// Checks are the opened policy checks, only when asked for.
	Checks json.RawMessage `json:"checks,omitempty"`
}

// Sealed states of a replayed record (SPEC.md, "Replaying sealed archives").
const (
	SealedOpened    = "opened"
	SealedNotOpened = "not_opened"
	SealedRefused   = "refused"
	// SealedNotSealed: the replay had keys, but the archived object is not a
	// sealed record (an older format Spellguard can read).
	SealedNotSealed = "not_sealed"
)

// ReplaySealed is what opening a sealed archived message found.
type ReplaySealed struct {
	State string `json:"state"`
	// Code is the opener's refusal code when the record didn't open.
	Code string `json:"code,omitempty"`
	// OpenedWith is the key id that opened it.
	OpenedWith string `json:"opened_with,omitempty"`
	// SealedTo is every key the record is sealed to when it opened, or the
	// untrusted ones when it was refused for them.
	SealedTo []sealed.Recipient `json:"sealed_to,omitempty"`
	// Commitment is "matches" when the signed message_hash is the keyed
	// commitment of the opened message, "mismatch" otherwise.
	Commitment string `json:"commitment,omitempty"`
	// Message is the opened message, only when asked for.
	Message json.RawMessage `json:"message,omitempty"`
}

// ReplayReport is the result of Replay.
type ReplayReport struct {
	OK      bool   `json:"ok"`
	Session string `json:"session"`
	// VerificationOK is whether the whole export verified.
	VerificationOK bool           `json:"verification_ok"`
	Records        []ReplayRecord `json:"records"`
	// Findings are the replay's own, then the verification's findings about
	// the stream or about one of the session's records.
	Findings []Finding `json:"findings"`
}

type replayLine struct {
	line   ExportedRecord
	fields map[string]json.RawMessage
	at     time.Time
	result RecordResult
}

func rawString(fields map[string]json.RawMessage, name string) string {
	var s string
	_ = json.Unmarshal(fields[name], &s)
	return s
}

// Replay verifies the bundle and walks one session's records in order, as
// SPEC.md's "Replaying a session" describes. It returns an error only when the
// bundle cannot be verified at all.
func Replay(ctx context.Context, b *Bundle, session string, opts Options) (*ReplayReport, error) {
	verification, err := Verify(ctx, b, opts)
	if err != nil {
		return nil, err
	}
	// Verify reports the exported lines first, in order: each line's own
	// result, so two lines with one id never share a signature state.
	var lines []replayLine
	for i, line := range b.Records {
		_, fields, err := objectFields(line.Record)
		if err != nil || rawString(fields, "correlation_id") != session || session == "" {
			continue
		}
		at, _ := parseTime(rawString(fields, "timestamp"))
		var result RecordResult
		if i < len(verification.Records) && verification.Records[i].ID == line.ID {
			result = verification.Records[i]
		}
		lines = append(lines, replayLine{line: line, fields: fields, at: at, result: result})
	}
	sort.SliceStable(lines, func(i, j int) bool {
		if !lines[i].at.Equal(lines[j].at) {
			return lines[i].at.Before(lines[j].at)
		}
		return lines[i].line.ID < lines[j].line.ID
	})

	links := map[string]string{}
	for _, a := range b.Manifest.Archives {
		links[a.ArchiveRef] = a.URL
	}
	checksLinks := map[string]string{}
	for _, c := range b.Manifest.Checks {
		checksLinks[c.LogID] = c.URL
	}
	client := &http.Client{Timeout: defaultTimeout}
	if opts.HTTPClient != nil {
		c := *opts.HTTPClient
		client = &c
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

	// Each record's archive is read and opened on its own, up to
	// opts.Concurrency at a time (each open may be a KMS call), into its
	// own findings; the records and their findings are then put back in
	// session order, so the report doesn't depend on which finished first.
	records := make([]ReplayRecord, len(lines))
	perRecord := make([]*findingSet, len(lines))
	concurrency := opts.Concurrency
	if concurrency <= 0 {
		concurrency = 8
	}
	var (
		progressMu sync.Mutex
		done       int
		wg         sync.WaitGroup
	)
	next := make(chan int)
	for w := 0; w < concurrency && w < len(lines); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range next {
				own := &findingSet{seen: map[string]bool{}}
				records[i] = replayRecord(ctx, client, lines[i], links, checksLinks, verification.Stream.Organization, opts, own)
				perRecord[i] = own
				if opts.Progress != nil {
					progressMu.Lock()
					done++
					opts.Progress(done, len(lines))
					progressMu.Unlock()
				}
			}
		}()
	}
	for i := range lines {
		next <- i
	}
	close(next)
	wg.Wait()

	findings := &findingSet{seen: map[string]bool{}}
	inSession := map[string]bool{}
	report := &ReplayReport{Session: session, VerificationOK: verification.OK, Records: records}
	for i, l := range lines {
		inSession[l.line.ID] = true
		for _, f := range perRecord[i].list {
			findings.addFinding(f.Code, f.Message, f.Seq, deref(f.RecordID), deref(f.KeyID))
		}
	}

	// The replay's own failing findings (a changed archive, a sealed record
	// that was refused or whose commitment doesn't match).
	replayFails := false
	for _, f := range findings.list {
		if f.Fails {
			replayFails = true
		}
	}
	for _, f := range verification.Findings {
		if f.RecordID == nil || inSession[*f.RecordID] {
			findings.addFinding(f.Code, f.Message, f.Seq, deref(f.RecordID), deref(f.KeyID))
		}
	}
	report.Findings = findings.sorted()
	report.OK = verification.OK && !replayFails
	return report, nil
}

// replayRecord builds one record of the replay: its signed fields, its
// archive state and, with keys, its sealed state.
func replayRecord(ctx context.Context, client *http.Client, l replayLine, links, checksLinks map[string]string, organization string, opts Options, findings *findingSet) ReplayRecord {
	result := l.result
	rec := ReplayRecord{
		ID: l.line.ID, Timestamp: rawString(l.fields, "timestamp"), AgentID: rawString(l.fields, "agent_id"),
		Direction: rawString(l.fields, "direction"), SenderID: rawString(l.fields, "sender_id"),
		RecipientID: rawString(l.fields, "recipient_id"), EventType: rawString(l.fields, "event_type"),
		ResponseLevel: rawString(l.fields, "response_level"), Status: result.Status,
		Codes: append([]string{}, result.Codes...), Signature: result.Signature,
		Seq: result.Seq, UploadedAt: result.UploadedAt,
	}
	if ref := rawString(l.fields, "archive_ref"); ref != "" {
		rec.ArchiveRef = &ref
	}
	var body []byte
	rec.Archive, body = archiveState(ctx, client, rec, l.line, links, findings)
	if rec.Archive == ArchiveMatches && opensSealed(opts) {
		rec.Sealed = sealedState(rec, l.line, body, organization, opts, findings)
	}
	if want, ok := sealedChecksSHA256(l.fields); ok && opensSealed(opts) {
		rec.Checks = checksState(ctx, client, rec, want, checksLinks, organization, opts, findings)
	}
	return rec
}

// sealedChecksSHA256 is the record's metadata.seal.checksSha256, the
// SHA-256 of its sealed policy-checks envelope, when it names one.
// Metadata is covered by the record's checkpoint, not by its signature.
func sealedChecksSHA256(fields map[string]json.RawMessage) (string, bool) {
	raw := fields["metadata"]
	var text string
	if json.Unmarshal(raw, &text) == nil {
		raw = json.RawMessage(text)
	}
	var meta struct {
		Seal *struct {
			ChecksSHA256 string `json:"checksSha256"`
		} `json:"seal"`
	}
	if json.Unmarshal(raw, &meta) != nil || meta.Seal == nil {
		return "", false
	}
	sum := meta.Seal.ChecksSHA256
	if len(sum) != 64 || strings.Trim(sum, "0123456789abcdef") != "" {
		return "", false
	}
	return sum, true
}

// checksState reads a record's sealed policy-checks object through the
// export's link, checks its envelope hashes to the record's
// metadata.seal.checksSha256, and opens it with the organization's keys: a
// policy-checks object for this record, sealed for the export's
// organization alone (SPEC.md, "Replaying sealed archives").
func checksState(ctx context.Context, client *http.Client, rec ReplayRecord, want string, links map[string]string, organization string, opts Options, findings *findingSet) *ReplayChecks {
	unavailable := func(why string) *ReplayChecks {
		findings.add(CodeSealedChecksUnavailable, fmt.Sprintf("The sealed policy checks of record %s could not be read (%s), so they were not checked.", rec.ID, why), nil, rec.ID)
		return &ReplayChecks{State: ChecksUnavailable}
	}
	link, ok := links[rec.ID]
	if !ok {
		return unavailable("the export has no link for them")
	}
	body, why := fetchObject(ctx, client, link)
	if body == nil {
		return unavailable(why)
	}
	envelope, kind := archivedEnvelope(body)
	if kind != envelopeSealed || sealed.EnvelopeSHA256([]byte(envelope)) != want {
		findings.add(CodeSealedChecksChanged, fmt.Sprintf("The sealed policy checks of record %s are not the object the record names (its metadata.seal.checksSha256 %s): they were changed or replaced.", rec.ID, want), nil, rec.ID)
		return &ReplayChecks{State: ChecksChanged, Code: string(sealed.CodeEnvelopeMismatch)}
	}
	trusted, kms := sealTrust(opts)
	opened, err := sealed.Open([]byte(envelope), opts.SealKeys, sealed.Options{
		Kind: sealed.KindPolicyChecks, Record: rec.ID, Organization: organization,
		Trusted: trusted, KMS: kms, EnvelopeSHA256: want,
	})
	if err == nil && (len(opened.Header.Organizations) != 1 || opened.Header.Organizations[0] != organization) {
		err = &sealed.Error{Code: sealed.CodeWrongOrganization, Message: "the policy checks are sealed for more than the export's organization"}
	}
	if err != nil {
		var se *sealed.Error
		code := sealed.Code("")
		if errors.As(err, &se) {
			code = se.Code
		}
		state := &ReplayChecks{State: ChecksRefused, Code: string(code)}
		switch code {
		case sealed.CodeNoMatchingKey:
			state.State = ChecksNotOpened
			findings.add(CodeSealedChecksNotOpened, fmt.Sprintf("The sealed policy checks of record %s are not sealed to any key given, so they were not opened.", rec.ID), nil, rec.ID)
		case sealed.CodeUntrustedRecipient:
			names := make([]string, len(se.Untrusted))
			for i, r := range se.Untrusted {
				names[i] = fmt.Sprintf("%s (organization %s)", r.KID, r.Org)
			}
			findings.add(CodeSealedChecksRefused, fmt.Sprintf("The sealed policy checks of record %s are also sealed to keys not given or trusted, and may be exposed to them: %s.", rec.ID, strings.Join(names, ", ")), nil, rec.ID)
		case sealed.CodeUnwrapFailed:
			why := string(code)
			if se.Err != nil {
				why = se.Err.Error()
			}
			findings.add(CodeSealedChecksRefused, fmt.Sprintf("The sealed policy checks of record %s could not be unwrapped, so they were not checked: %s.", rec.ID, strings.TrimSuffix(why, ".")), nil, rec.ID)
		default:
			findings.add(CodeSealedChecksRefused, fmt.Sprintf("The sealed policy checks of record %s were refused (%s).", rec.ID, code), nil, rec.ID)
		}
		return state
	}
	state := &ReplayChecks{State: ChecksOpened, OpenedWith: opened.KeyID}
	if opts.ShowSealedContent {
		if json.Valid(opened.Plaintext) {
			state.Checks = json.RawMessage(opened.Plaintext)
		} else {
			quoted, _ := json.Marshal(string(opened.Plaintext))
			state.Checks = quoted
		}
	}
	return state
}

// sealTrust is the opener's trust list and KMS keys for a replay: every
// trusted key, the key files given, and the KMS keys the caller can use
// (SealKMS), or else each trusted KMS key through the unwrapper. A KMS key
// that can't be used falls through to the next (sealed.Open).
func sealTrust(opts Options) ([]sealed.TrustedKey, []sealed.KMSKey) {
	trusted := append([]sealed.TrustedKey(nil), opts.SealTrusted...)
	kms := append([]sealed.KMSKey(nil), opts.SealKMS...)
	if len(kms) == 0 {
		for _, t := range opts.SealTrusted {
			if t.Type == sealed.TypeAWSKMSRSA && opts.SealUnwrapper != nil {
				kms = append(kms, sealed.KMSKey{KID: t.KID, KeyARN: t.KeyARN, Unwrapper: opts.SealUnwrapper})
			}
		}
	}
	for _, k := range opts.SealKeys {
		trusted = append(trusted, sealed.TrustX25519(k.ID()))
	}
	return trusted, kms
}

// fetchObject reads an object through a presigned https link, or says why
// it couldn't.
func fetchObject(ctx context.Context, client *http.Client, link string) ([]byte, string) {
	if u, err := url.Parse(link); err != nil || u.Scheme != "https" || u.User != nil {
		return nil, "its link is not an https URL"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return nil, err.Error()
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err.Error()
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxObjectBytes+1))
	if err != nil {
		return nil, err.Error()
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Sprintf("HTTP %d", resp.StatusCode)
	}
	if len(body) > maxObjectBytes {
		return nil, "it is too large"
	}
	return body, ""
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// archiveState applies SPEC.md's archive table to one record. It returns the
// object's bytes when they match what the Verifier signed.
func archiveState(ctx context.Context, client *http.Client, rec ReplayRecord, line ExportedRecord, links map[string]string, findings *findingSet) (string, []byte) {
	if rec.ArchiveRef == nil {
		return ArchiveNone, nil
	}
	var want string
	if rec.Signature == SignatureValid && line.SignedRecord != nil {
		if _, signed, err := objectFields(*line.SignedRecord); err == nil {
			want = rawString(signed, "archive_sha256")
		}
	}
	if want == "" {
		return ArchiveNotSigned, nil
	}
	ref := *rec.ArchiveRef
	unavailable := func(why string) (string, []byte) {
		findings.add(CodeArchiveUnavailable, fmt.Sprintf("The archived message %s could not be read (%s), so it was not checked.", ref, why), nil, rec.ID)
		return ArchiveUnavailable, nil
	}
	link, ok := links[ref]
	if !ok {
		return unavailable("the export has no link for it")
	}
	body, why := fetchObject(ctx, client, link)
	if body == nil {
		return unavailable(why)
	}
	if got := sha256Hex(body); !strings.EqualFold(got, want) {
		findings.add(CodeArchiveChanged, fmt.Sprintf("The archived message %s hashes to %s, but the Verifier signed %s: it was changed or replaced.", ref, got, want), nil, rec.ID)
		return ArchiveChanged, nil
	}
	return ArchiveMatches, body
}

// opensSealed reports whether the replay was given any key to open sealed
// archives with: a key file, KMS keys from the caller, or an unwrapper and a
// trusted KMS key.
func opensSealed(opts Options) bool {
	if len(opts.SealKeys) > 0 || len(opts.SealKMS) > 0 {
		return true
	}
	for _, t := range opts.SealTrusted {
		if t.Type == sealed.TypeAWSKMSRSA && opts.SealUnwrapper != nil {
			return true
		}
	}
	return false
}

// sealedState opens a sealed archived message with the organization's keys
// and checks its keyed commitment against the signed message_hash (SPEC.md,
// "Replaying sealed archives"). The object already matches the hash the
// Verifier signed, and the record's archive_ref and message_hash are its
// signed values. An object that isn't a sealed record returns nil.
func sealedState(rec ReplayRecord, line ExportedRecord, body []byte, organization string, opts Options, findings *findingSet) *ReplaySealed {
	ref := *rec.ArchiveRef
	envelope, kind := archivedEnvelope(body)
	switch kind {
	case envelopeOlder:
		findings.add(CodeSealedNotSealed, fmt.Sprintf("The archived message %s is not sealed: it is in a format Spellguard can read.", ref), nil, rec.ID)
		return &ReplaySealed{State: SealedNotSealed}
	case envelopeSuspect:
		findings.add(CodeSealedRefused, fmt.Sprintf("The archived message %s is neither a sealed record nor an older format Spellguard writes, although its object matches what the Verifier signed.", ref), nil, rec.ID)
		return &ReplaySealed{State: SealedRefused, Code: string(sealed.CodeMalformed)}
	}
	var messageHash string
	if line.SignedRecord != nil {
		if _, signed, err := objectFields(*line.SignedRecord); err == nil {
			messageHash = rawString(signed, "message_hash")
		}
	}
	trusted, kms := sealTrust(opts)
	opened, err := sealed.Open([]byte(envelope), opts.SealKeys, sealed.Options{
		Kind: sealed.KindArchive, Record: ref, Organization: organization, Trusted: trusted, KMS: kms,
	})
	if err != nil {
		var se *sealed.Error
		code := sealed.Code("")
		if errors.As(err, &se) {
			code = se.Code
		}
		state := &ReplaySealed{State: SealedRefused, Code: string(code)}
		switch code {
		case sealed.CodeNoMatchingKey:
			state.State = SealedNotOpened
			findings.add(CodeSealedNotOpened, fmt.Sprintf("The sealed message %s is not sealed to any key given, so its commitment was not checked.", ref), nil, rec.ID)
		case sealed.CodeUntrustedRecipient:
			state.SealedTo = se.Untrusted
			names := make([]string, len(se.Untrusted))
			for i, r := range se.Untrusted {
				names[i] = fmt.Sprintf("%s (organization %s)", r.KID, r.Org)
			}
			findings.add(CodeSealedUntrustedRecipient, fmt.Sprintf("The sealed message %s is also sealed to keys not given or trusted, and may be exposed to them: %s.", ref, strings.Join(names, ", ")), nil, rec.ID)
		case sealed.CodeUnwrapFailed:
			// The key holder (KMS, or an unwrap command) refused or failed:
			// say why, since it may be the key's state or a permission
			// rather than the object.
			why := string(code)
			if se != nil && se.Err != nil {
				why = se.Err.Error()
			}
			findings.add(CodeSealedRefused, fmt.Sprintf("The sealed message %s could not be unwrapped, so it was not checked: %s.", ref, strings.TrimSuffix(why, ".")), nil, rec.ID)
		default:
			findings.add(CodeSealedRefused, fmt.Sprintf("The sealed message %s was refused (%s) although its object matches what the Verifier signed.", ref, code), nil, rec.ID)
		}
		return state
	}
	state := &ReplaySealed{
		State: SealedOpened, OpenedWith: opened.KeyID, SealedTo: opened.Header.Recipients,
		Commitment: "mismatch",
	}
	if messageHash != "" && opened.CommitmentMatches(opened.Plaintext, messageHash) {
		state.Commitment = "matches"
	} else {
		findings.add(CodeSealedCommitmentMismatch, fmt.Sprintf("The sealed message %s opened, but the signed message_hash is not its keyed commitment.", ref), nil, rec.ID)
	}
	if opts.ShowSealedContent {
		if json.Valid(opened.Plaintext) {
			state.Message = json.RawMessage(opened.Plaintext)
		} else {
			quoted, _ := json.Marshal(string(opened.Plaintext))
			state.Message = quoted
		}
	}
	return state
}

// Kinds of archived object, for a keyed replay.
const (
	envelopeSealed  = "sealed"
	envelopeOlder   = "older"
	envelopeSuspect = "suspect"
)

// archivedEnvelope reads an archived object's envelope, strictly, and
// classifies it as sealed (version 4), an older format Spellguard can read
// (a v3 JSON envelope, a v2 base64 one, or a v3 envelope stored at the top
// level, as Management reads them), or suspect: anything else, which a keyed
// replay refuses rather than skips. Strictly means no repeated key in the
// wrapper or the envelope, compared ignoring case (Go's decoder matches field
// names that way, and JavaScript keeps the last of two), and the envelope's
// member spelled exactly `encryptedEnvelope`, its version exactly `version`.
func archivedEnvelope(body []byte) (string, string) {
	wrapper, ok := strictObject(body)
	if !ok {
		return "", envelopeSuspect
	}
	raw, ok := wrapper["encryptedEnvelope"]
	if !ok {
		if isV3Envelope(wrapper) {
			return "", envelopeOlder
		}
		return "", envelopeSuspect
	}
	var text string
	if json.Unmarshal(raw, &text) != nil || text == "" {
		return "", envelopeSuspect
	}
	if inner, isObject := strictObject([]byte(text)); isObject {
		switch {
		case string(inner["version"]) == "4":
			return text, envelopeSealed
		case isV3Envelope(inner):
			return text, envelopeOlder
		}
		return "", envelopeSuspect
	}
	if !json.Valid([]byte(text)) {
		if _, err := base64.StdEncoding.DecodeString(text); err == nil {
			return text, envelopeOlder
		}
	}
	return "", envelopeSuspect
}

// strictObject decodes a JSON object's members. It refuses a repeated key,
// compared ignoring case, a key differing only in case from `encryptedEnvelope`
// or `version`, and anything after the object.
func strictObject(text []byte) (map[string]json.RawMessage, bool) {
	dec := json.NewDecoder(bytes.NewReader(text))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return nil, false
	}
	out := map[string]json.RawMessage{}
	var keys []string
	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return nil, false
		}
		key, ok := tok.(string)
		if !ok {
			return nil, false
		}
		for _, k := range keys {
			if strings.EqualFold(k, key) {
				return nil, false
			}
		}
		for _, k := range []string{"encryptedEnvelope", "version"} {
			if k != key && strings.EqualFold(k, key) {
				return nil, false
			}
		}
		keys = append(keys, key)
		var value json.RawMessage
		if err := dec.Decode(&value); err != nil {
			return nil, false
		}
		out[key] = value
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim('}') {
		return nil, false
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, false
	}
	return out, true
}

// isV3Envelope is Management's test for a v3 envelope: version 3, a nonce
// and a ciphertext, and both wrapped data keys, all strings.
func isV3Envelope(m map[string]json.RawMessage) bool {
	if string(m["version"]) != "3" {
		return false
	}
	isString := func(raw json.RawMessage) bool {
		var s string
		return raw != nil && json.Unmarshal(raw, &s) == nil
	}
	dek, ok := strictObject(m["wrappedDEK"])
	return ok && isString(m["nonce"]) && isString(m["ciphertext"]) &&
		isString(dek["kms"]) && isString(dek["management"])
}

// WriteText writes the replay for a person to read.
func (r *ReplayReport) WriteText(w io.Writer) error {
	var b strings.Builder
	fmt.Fprintf(&b, "session      %s, %d %s\n", inert(r.Session), len(r.Records), plural(len(r.Records), "record", "records"))
	if r.VerificationOK {
		b.WriteString("export       verified\n\n")
	} else {
		b.WriteString("export       FAILED verification (see problems)\n\n")
	}
	for _, rec := range r.Records {
		checkpoint := "pending"
		if rec.Seq != nil && rec.Status != StatusPending {
			checkpoint = fmt.Sprintf("checkpoint %d", *rec.Seq)
		}
		sealedNote := ""
		if rec.Sealed != nil {
			sealedNote = "  sealed " + rec.Sealed.State
			if rec.Sealed.Commitment != "" {
				sealedNote += ", commitment " + rec.Sealed.Commitment
			}
		}
		if rec.Checks != nil {
			sealedNote += "  checks " + rec.Checks.State
		}
		// Every value from the bundle or an archive goes through inert, so a
		// line can't break the report or drive the terminal (a forged
		// "PASSED", or a code that hides what follows).
		fmt.Fprintf(&b, "%s  %s %s -> %s  %s  %s  signature %s  %s  archive %s%s\n",
			inert(rec.Timestamp), inert(rec.Direction), inert(rec.SenderID), inert(rec.RecipientID),
			inert(orDash(&rec.ResponseLevel)), strings.ToUpper(rec.Status), rec.Signature, checkpoint, rec.Archive, sealedNote)
		if rec.Sealed != nil && len(rec.Sealed.Message) > 0 {
			message := rec.Sealed.Message
			var compact bytes.Buffer
			if json.Compact(&compact, message) == nil {
				message = compact.Bytes()
			}
			fmt.Fprintf(&b, "    message  %s\n", inert(string(message)))
		}
		if rec.Checks != nil && len(rec.Checks.Checks) > 0 {
			checks := rec.Checks.Checks
			var compact bytes.Buffer
			if json.Compact(&compact, checks) == nil {
				checks = compact.Bytes()
			}
			fmt.Fprintf(&b, "    checks   %s\n", inert(string(checks)))
		}
	}
	var fails, warns []Finding
	for _, f := range r.Findings {
		switch f.Severity {
		case SeverityFail:
			fails = append(fails, f)
		case SeverityWarning:
			warns = append(warns, f)
		}
	}
	if len(fails) > 0 {
		b.WriteString("\nproblems\n")
		for _, f := range fails {
			subject := ""
			if f.RecordID != nil {
				subject = inert(*f.RecordID) + "  "
			}
			fmt.Fprintf(&b, "  %s%s\n", subject, inert(f.Message))
		}
	}
	if len(warns) > 0 {
		b.WriteString("\nwarnings\n")
		for _, f := range warns {
			fmt.Fprintf(&b, "  %s\n", inert(f.Message))
		}
	}
	if r.OK {
		b.WriteString("\nPASSED: the export verified and every archived message checked matches what the Verifier signed.\n")
	} else {
		b.WriteString("\nFAILED: see problems.\n")
	}
	_, err := io.WriteString(w, b.String())
	return err
}
