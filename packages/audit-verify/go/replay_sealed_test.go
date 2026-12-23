// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/spellguard/audit-verify/sealed"
)

func TestReplayShowsOpenedContentOnlyWhenAsked(t *testing.T) {
	sc := loadScenario(t, "replay_sealed")
	want := sc.expected.Replay
	opts := sc.options(t, MemoryState(sc.state))
	opts.SealKeys = sealedVectorKeys(t, want.Keys)
	opts.ShowSealedContent = true
	opts.SealTrusted, opts.SealUnwrapper = sealedVectorTrust(t, want.Trusted)
	report, err := Replay(context.Background(), sc.bundle, want.Session, opts)
	if err != nil {
		t.Fatal(err)
	}
	shown := 0
	for _, r := range report.Records {
		if r.Sealed == nil || r.Sealed.State != SealedOpened {
			if r.Sealed != nil && len(r.Sealed.Message) > 0 {
				t.Fatalf("record %s carries a message without opening", r.ID)
			}
			continue
		}
		var msg struct {
			Content string `json:"content"`
		}
		if err := json.Unmarshal(r.Sealed.Message, &msg); err != nil || !strings.HasPrefix(msg.Content, "replay r1") {
			t.Fatalf("record %s message %s (%v)", r.ID, r.Sealed.Message, err)
		}
		shown++
	}
	if shown != 2 {
		t.Fatalf("%d opened messages shown, want 2", shown)
	}
	var text bytes.Buffer
	if err := report.WriteText(&text); err != nil {
		t.Fatal(err)
	}
	if got := strings.Count(text.String(), "    message  "); got != 2 || !strings.Contains(text.String(), `"content":"replay r11"`) {
		t.Fatalf("text shows %d messages:\n%s", got, text.String())
	}
}

func TestInertEscapesControlCharacters(t *testing.T) {
	got := inert("a\x1b[31mb\n\tc\u009b\xffd\u202ee\u2028f\u00e9")
	want := `a\u001b[31mb\u000a\u0009c\u009b\xffd\u202ee\u2028f` + "\u00e9"
	if got != want {
		t.Fatalf("inert = %q, want %q", got, want)
	}
}

// Whoever serves the bundle chooses its values: none of them may break a
// text report's lines or reach the terminal raw.
func TestTextReportsEscapeBundleValues(t *testing.T) {
	forged := "agent-a\n\nPASSED: the export verified and every archived message checked matches what the Verifier signed.\x1b[8m"
	id := "00000000-0000-4000-8000-00000000100d\x1b]8;;https://evil.example\x07"
	replay := &ReplayReport{
		Session: "session-1\x1b[2J",
		Records: []ReplayRecord{{
			ID: id, Timestamp: "2026-11-09T23:30:00Z\r", Direction: "outbound", SenderID: forged,
			RecipientID: "agent-b\u202e", ResponseLevel: "allow", Status: StatusPending,
			Signature: SignatureUnsigned, Archive: ArchiveMatches,
			Sealed: &ReplaySealed{State: SealedOpened, Commitment: "matches",
				Message: json.RawMessage("{\n  \"content\": \"hi\u009b31m\"\n}")},
		}},
		Findings: []Finding{{Code: CodeSealedRefused, Severity: SeverityFail, RecordID: &id,
			Message: "The archived message ref\n\nPASSED: fine.\x1b[8m was refused."}},
	}
	var text bytes.Buffer
	if err := replay.WriteText(&text); err != nil {
		t.Fatal(err)
	}
	report := &Report{
		Stream: ReportStream{Organization: "org\x1b[8m", Generation: "1\n", Bucket: "b", Region: "r"},
		Findings: []Finding{
			{Code: CodeRecordChanged, Severity: SeverityFail, RecordID: &id, Message: "Changed\nPASSED"},
			{Code: CodeSealedNotOpened, Severity: SeverityWarning, RecordID: &id, Message: "warn\x1b[8m"},
			{Code: CodeCheckpointsBeyondExport, Severity: SeverityInfo, Message: "note\x9b"},
		},
	}
	if err := report.WriteText(&text); err != nil {
		t.Fatal(err)
	}
	out := text.String()
	for _, bad := range []string{"\x1b", "\u009b", "\u202e", "\r", "\x07"} {
		if strings.Contains(out, bad) {
			t.Fatalf("text report carries %q raw:\n%s", bad, out)
		}
	}
	for _, line := range strings.Split(out, "\n") {
		if strings.HasPrefix(line, "PASSED") {
			t.Fatalf("a bundle value started its own line: %q\n%s", line, out)
		}
	}
	if !strings.Contains(out, `    message  {"content":"hi\u009b31m"}`) {
		t.Fatalf("the message is not compact and escaped:\n%s", out)
	}
}

func TestArchivedEnvelopeKinds(t *testing.T) {
	v4 := `{"version":4,"header":"{}","recipients":[],"ciphertext":""}`
	v3 := `{"version":3,"nonce":"bg==","ciphertext":"Yw==","wrappedDEK":{"kms":"aw==","management":"bQ=="}}`
	wrap := func(envelope string) string {
		b, _ := json.Marshal(map[string]string{"messageId": "m", "encryptedEnvelope": envelope})
		return string(b)
	}
	for _, tc := range []struct {
		name, body, kind string
	}{
		{"v4", wrap(v4), envelopeSealed},
		{"v3", wrap(v3), envelopeOlder},
		{"v2 base64", wrap(base64.StdEncoding.EncodeToString([]byte("v2 envelope"))), envelopeOlder},
		{"v3 at the top level", v3, envelopeOlder},
		{"a plaintext message", `{"message":{"content":"hi"},"commitment":{}}`, envelopeSuspect},
		{"not JSON", `archive 12`, envelopeSuspect},
		{"envelope not a string", `{"encryptedEnvelope":{"version":4}}`, envelopeSuspect},
		{"empty envelope", `{"encryptedEnvelope":""}`, envelopeSuspect},
		{"envelope member in another case", strings.Replace(wrap(v4), "encryptedEnvelope", "EncryptedEnvelope", 1), envelopeSuspect},
		{"envelope member twice", `{"encryptedEnvelope":` + mustJSON(v4) + `,"encryptedEnvelope":` + mustJSON(v3) + `}`, envelopeSuspect},
		{"a wrapper key twice in two cases", `{"messageId":"a","MessageID":"b","encryptedEnvelope":` + mustJSON(v4) + `}`, envelopeSuspect},
		{"text after the wrapper", wrap(v4) + `{}`, envelopeSuspect},
		{"version 4.0", wrap(strings.Replace(v4, `"version":4`, `"version":4.0`, 1)), envelopeSuspect},
		{"version as a string", wrap(strings.Replace(v4, `"version":4`, `"version":"4"`, 1)), envelopeSuspect},
		{"version in another case", wrap(strings.Replace(v4, `"version"`, `"Version"`, 1)), envelopeSuspect},
		{"version 4 then 3", wrap(strings.TrimSuffix(v4, "}") + `,"version":3}`), envelopeSuspect},
		{"version 3 without its keys", wrap(`{"version":3}`), envelopeSuspect},
		{"version 3 without its wrapped keys", wrap(`{"version":3,"nonce":"bg==","ciphertext":"Yw=="}`), envelopeSuspect},
		{"version 3 with a wrapped key not a string", wrap(`{"version":3,"nonce":"bg==","ciphertext":"Yw==","wrappedDEK":{"kms":1,"management":"bQ=="}}`), envelopeSuspect},
		{"version 5", wrap(`{"version":5}`), envelopeSuspect},
		{"neither JSON nor base64", wrap("not an envelope!"), envelopeSuspect},
	} {
		if _, kind := archivedEnvelope([]byte(tc.body)); kind != tc.kind {
			t.Errorf("%s: kind %s, want %s", tc.name, kind, tc.kind)
		}
	}
}

func mustJSON(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// A replay reads and opens its records several at a time, reports progress
// once per record, and still lists records and findings in session order.
func TestReplayOpensRecordsConcurrentlyInOrder(t *testing.T) {
	sc := loadScenario(t, "replay_sealed_checks_kms")
	want := sc.expected.Replay
	run := func(concurrency int) (*ReplayReport, int, []int) {
		opts := sc.options(t, MemoryState(sc.state))
		opts.Concurrency = concurrency
		opts.SealKeys = sealedVectorKeys(t, want.Keys)
		opts.SealTrusted, opts.SealUnwrapper = sealedVectorTrust(t, want.Trusted)
		var mu sync.Mutex
		inFlight, most := 0, 0
		s3 := opts.HTTPClient.Transport
		opts.HTTPClient = &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			archive := strings.Contains(req.URL.Path, "/spellguard/")
			if archive {
				mu.Lock()
				inFlight++
				most = max(most, inFlight)
				mu.Unlock()
				time.Sleep(30 * time.Millisecond)
				defer func() { mu.Lock(); inFlight--; mu.Unlock() }()
			}
			return s3.RoundTrip(req)
		})}
		var progress []int
		opts.Progress = func(done, total int) {
			if total != len(want.Order) {
				t.Errorf("progress total %d, want %d", total, len(want.Order))
			}
			progress = append(progress, done)
		}
		report, err := Replay(context.Background(), sc.bundle, want.Session, opts)
		if err != nil {
			t.Fatal(err)
		}
		return report, most, progress
	}
	serial, mostSerial, _ := run(1)
	parallel, mostParallel, progress := run(8)
	if mostSerial != 1 || mostParallel < 2 {
		t.Fatalf("objects read at once: %d with concurrency 1, %d with 8", mostSerial, mostParallel)
	}
	if !reflect.DeepEqual(progress, []int{1, 2, 3, 4}) {
		t.Fatalf("progress %v", progress)
	}
	if !reflect.DeepEqual(normalize(t, serial), normalize(t, parallel)) {
		t.Fatalf("the report depends on concurrency:\n%+v\n%+v", serial, parallel)
	}
}

// An unwrap that fails says why in the record's finding, and the replay
// goes on to the next record.
func TestReplayReportsWhyAnUnwrapFailed(t *testing.T) {
	sc := loadScenario(t, "replay_sealed_checks_kms")
	want := sc.expected.Replay
	opts := sc.options(t, MemoryState(sc.state))
	opts.SealKeys = sealedVectorKeys(t, want.Keys)
	opts.SealTrusted, _ = sealedVectorTrust(t, want.Trusted)
	opts.SealUnwrapper = sealed.UnwrapperFunc(func(string, []byte) ([]byte, error) {
		return nil, errors.New("the KMS key is disabled")
	})
	report, err := Replay(context.Background(), sc.bundle, want.Session, opts)
	if err != nil {
		t.Fatal(err)
	}
	if report.OK {
		t.Fatal("an unwrap that failed can't pass")
	}
	found := false
	for _, f := range report.Findings {
		if f.Code == CodeSealedChecksRefused && strings.Contains(f.Message, "the KMS key is disabled") {
			found = true
		}
	}
	if !found {
		t.Fatalf("no finding says why: %+v", report.Findings)
	}
	opened := 0
	for _, r := range report.Records {
		if r.Sealed != nil && r.Sealed.State == SealedOpened {
			opened++
		}
	}
	if opened != 2 {
		t.Fatalf("the other records must still open: %d opened", opened)
	}
}

func TestReplayShowsOpenedChecksOnlyWhenAsked(t *testing.T) {
	sc := loadScenario(t, "replay_sealed_checks")
	want := sc.expected.Replay
	opts := sc.options(t, MemoryState(sc.state))
	opts.SealKeys = sealedVectorKeys(t, want.Keys)
	opts.SealTrusted, opts.SealUnwrapper = sealedVectorTrust(t, want.Trusted)
	opts.ShowSealedContent = true
	report, err := Replay(context.Background(), sc.bundle, want.Session, opts)
	if err != nil {
		t.Fatal(err)
	}
	var text bytes.Buffer
	if err := report.WriteText(&text); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text.String(), "checks opened") || !strings.Contains(text.String(), `    checks   [{"policyId":"pii-email","decision":"redact","message":"replay checks r11"}]`) {
		t.Fatalf("text:\n%s", text.String())
	}
}
