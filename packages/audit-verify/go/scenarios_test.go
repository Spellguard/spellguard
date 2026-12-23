// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"context"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/spellguard/audit-verify/sealed"
)

const scenarioDir = "../testdata/scenarios"

type expectedOutcome struct {
	Now            string                     `json:"now"`
	AllowedBuckets []string                   `json:"allowed_buckets"`
	OK             bool                       `json:"ok"`
	Counts         Counts                     `json:"counts"`
	Signatures     SignatureCounts            `json:"signatures"`
	Capsules       CapsuleCounts              `json:"capsules"`
	CLL            *expectedCLL               `json:"cll"`
	Codes          []string                   `json:"codes"`
	Diffs          map[string]json.RawMessage `json:"diffs"`
	SignedDiffs    map[string]json.RawMessage `json:"signed_diffs"`
	CapsuleDiffs   map[string]json.RawMessage `json:"capsule_diffs"`
	Replay         *expectedReplay            `json:"replay"`
}

type expectedCLL struct {
	Count   int    `json:"count"`
	LastSeq *int64 `json:"last_seq"`
}

type expectedReplay struct {
	Session  string            `json:"session"`
	OK       bool              `json:"ok"`
	Codes    []string          `json:"codes"`
	Archives map[string]string `json:"archives"`
	Order    []string          `json:"order"`
	// Keys names sealed-v4 vector keys the replay opens sealed archives with;
	// Trusted names further keys it trusts without holding them. A trusted
	// RSA key (an AWS KMS key) is opened through an unwrapper holding the
	// vectors' RSA private key, as --unwrap-command would.
	Keys    []string `json:"keys"`
	Trusted []string `json:"trusted"`
	// Sealed is each sealed record's state, "opened/<commitment>" when it
	// opened.
	Sealed map[string]string `json:"sealed"`
	// Checks is the state of each record's sealed policy checks.
	Checks map[string]string `json:"checks"`
	// LineArchives, when given, is each replayed line's archive state in
	// order, for an export with two lines for one id.
	LineArchives []string `json:"line_archives"`
}

// sealedVectorKeys reads named private keys from the sealed-v4 vectors.
func sealedVectorKeys(t *testing.T, names []string) []*sealed.PrivateKey {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "testdata", "sealed-v4", "vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Keys []struct {
			Name       string `json:"name"`
			PrivateKey string `json:"privateKey"`
		} `json:"keys"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	var out []*sealed.PrivateKey
	for _, name := range names {
		found := false
		for _, k := range v.Keys {
			if k.Name == name {
				key, err := sealed.ParsePrivateKey([]byte(k.PrivateKey))
				if err != nil {
					t.Fatal(err)
				}
				out = append(out, key)
				found = true
			}
		}
		if !found {
			t.Fatalf("no sealed-v4 vector key %q", name)
		}
	}
	return out
}

// sealedVectorTrust is the trust entries for named sealed-v4 vector keys,
// and an unwrapper for the RSA (KMS) ones.
func sealedVectorTrust(t *testing.T, names []string) ([]sealed.TrustedKey, sealed.Unwrapper) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "testdata", "sealed-v4", "vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		RSAKeys []struct {
			Name            string `json:"name"`
			PrivateKeyPKCS8 string `json:"privateKeyPkcs8"`
			KID             string `json:"kid"`
			KeyARN          string `json:"keyArn"`
		} `json:"rsaKeys"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	var trusted []sealed.TrustedKey
	// One unwrapper for every RSA key named, as one --unwrap-command program
	// answers for every ARN; an ARN it can't reach is an error.
	held := map[string]*rsa.PrivateKey{}
	refused := map[string]bool{}
	unwrapper := sealed.UnwrapperFunc(func(arn string, wrap []byte) ([]byte, error) {
		priv, ok := held[arn]
		if !ok || refused[arn] {
			return nil, fmt.Errorf("AccessDeniedException: no access to %s (scenario)", arn)
		}
		return sealed.LocalRSAUnwrapper(priv, arn).Unwrap(arn, wrap)
	})
	anyHeld := false
	for _, name := range names {
		// "<name> (no unwrapper)" trusts an RSA key without opening with it;
		// "<name> (refused)" trusts it, and its holder refuses every unwrap
		// (a disabled key, a role this reader can't assume).
		name, trustOnly := strings.CutSuffix(name, " (no unwrapper)")
		name, refusedKey := strings.CutSuffix(name, " (refused)")
		rsaKey := false
		for _, k := range v.RSAKeys {
			if k.Name != name {
				continue
			}
			if trustOnly {
				trusted = append(trusted, sealed.TrustedKey{KID: k.KID, Type: sealed.TypeAWSKMSRSA, KeyARN: k.KeyARN})
				rsaKey = true
				continue
			}
			der, _ := base64.StdEncoding.DecodeString(k.PrivateKeyPKCS8)
			priv, err := x509.ParsePKCS8PrivateKey(der)
			if err != nil {
				t.Fatal(err)
			}
			trusted = append(trusted, sealed.TrustedKey{KID: k.KID, Type: sealed.TypeAWSKMSRSA, KeyARN: k.KeyARN})
			held[k.KeyARN] = priv.(*rsa.PrivateKey)
			refused[k.KeyARN] = refusedKey
			anyHeld = true
			rsaKey = true
		}
		if !rsaKey {
			trusted = append(trusted, sealed.TrustX25519(sealedVectorKeys(t, []string{name})[0].ID()))
		}
	}
	if !anyHeld {
		return trusted, nil
	}
	return trusted, unwrapper
}

func checkReplay(t *testing.T, sc scenario) {
	t.Helper()
	want := sc.expected.Replay
	opts := sc.options(t, MemoryState(sc.state))
	opts.SealKeys = sealedVectorKeys(t, want.Keys)
	opts.SealTrusted, opts.SealUnwrapper = sealedVectorTrust(t, want.Trusted)
	report, err := Replay(context.Background(), sc.bundle, want.Session, opts)
	if err != nil {
		t.Fatalf("Replay: %v", err)
	}
	codes := []string{}
	seen := map[string]bool{}
	for _, f := range report.Findings {
		if !seen[f.Code] {
			seen[f.Code] = true
			codes = append(codes, f.Code)
		}
	}
	sort.Strings(codes)
	if want.Codes == nil {
		want.Codes = []string{}
	}
	order := []string{}
	archives := map[string]string{}
	lineArchives := []string{}
	for _, r := range report.Records {
		order = append(order, r.ID)
		archives[r.ID] = r.Archive
		lineArchives = append(lineArchives, r.Archive)
		// Opened content enters the report only when asked for.
		if r.Sealed != nil && len(r.Sealed.Message) > 0 {
			t.Fatalf("record %s carries its opened message without ShowSealedContent", r.ID)
		}
	}
	if want.LineArchives != nil && !reflect.DeepEqual(lineArchives, want.LineArchives) {
		t.Fatalf("replay line archives: got %v, want %v", lineArchives, want.LineArchives)
	}
	if report.OK != want.OK || !reflect.DeepEqual(codes, want.Codes) || !reflect.DeepEqual(order, want.Order) || !reflect.DeepEqual(archives, want.Archives) {
		t.Fatalf("replay: got ok=%v codes=%v order=%v archives=%v\nwant %+v", report.OK, codes, order, archives, *want)
	}
	sealedStates := map[string]string{}
	for _, r := range report.Records {
		if r.Sealed == nil {
			continue
		}
		state := r.Sealed.State
		if r.Sealed.Commitment != "" {
			state += "/" + r.Sealed.Commitment
		}
		sealedStates[r.ID] = state
	}
	if want.Sealed == nil {
		want.Sealed = map[string]string{}
	}
	if !reflect.DeepEqual(sealedStates, want.Sealed) {
		t.Fatalf("replay sealed states: got %v, want %v", sealedStates, want.Sealed)
	}
	checksStates := map[string]string{}
	for _, r := range report.Records {
		if r.Checks != nil {
			checksStates[r.ID] = r.Checks.State
			if len(r.Checks.Checks) > 0 {
				t.Fatalf("record %s carries its opened checks without ShowSealedContent", r.ID)
			}
		}
	}
	if want.Checks == nil {
		want.Checks = map[string]string{}
	}
	if !reflect.DeepEqual(checksStates, want.Checks) {
		t.Fatalf("replay checks states: got %v, want %v", checksStates, want.Checks)
	}
}

type scenario struct {
	bundle   *Bundle
	s3       *fakeS3
	state    map[string]*SavedStream
	expected expectedOutcome
}

func loadScenario(t *testing.T, name string) scenario {
	t.Helper()
	return loadScenarioDir(t, filepath.Join(scenarioDir, name))
}

func loadScenarioDir(t *testing.T, dir string) scenario {
	t.Helper()
	bundle, err := LoadBundle(dir)
	if err != nil {
		t.Fatalf("LoadBundle: %v", err)
	}
	s3, err := loadFakeS3(filepath.Join(dir, "s3.json"))
	if err != nil {
		t.Fatalf("s3.json: %v", err)
	}
	var sc scenario
	sc.bundle, sc.s3 = bundle, s3
	raw, err := os.ReadFile(filepath.Join(dir, "expected.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &sc.expected); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(filepath.Join(dir, "state.json")); err == nil {
		var file stateFile
		if err := json.Unmarshal(raw, &file); err != nil {
			t.Fatal(err)
		}
		sc.state = file.Streams
	}
	return sc
}

func (sc scenario) options(t *testing.T, state StateStore) Options {
	t.Helper()
	now, err := time.Parse(time.RFC3339Nano, sc.expected.Now)
	if err != nil {
		t.Fatal(err)
	}
	return Options{
		AllowedBuckets: sc.expected.AllowedBuckets,
		Now:            now,
		HTTPClient:     &http.Client{Transport: sc.s3},
		State:          state,
	}
}

func scenarioNames(t *testing.T) []string {
	t.Helper()
	entries, err := os.ReadDir(scenarioDir)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		if e.IsDir() {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	return names
}

func normalize(t *testing.T, v any) any {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var out any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestSharedScenarios(t *testing.T) {
	names := scenarioNames(t)
	if len(names) < 70 {
		t.Fatalf("found %d scenarios, want at least 70", len(names))
	}
	for _, name := range names {
		t.Run(name, func(t *testing.T) {
			checkScenario(t, loadScenario(t, name))
		})
	}
}

// TestExternalScenarios checks scenarios written outside testdata, in the
// same layout, against their expected.json: the Management integration tests
// write one from the worker's own export and bucket, so the Go checker is
// held to the same outcome as the TypeScript one. It runs only when
// AUDIT_VERIFY_EXTERNAL_SCENARIOS names a directory of scenarios.
func TestExternalScenarios(t *testing.T) {
	root := os.Getenv("AUDIT_VERIFY_EXTERNAL_SCENARIOS")
	if root == "" {
		t.Skip("AUDIT_VERIFY_EXTERNAL_SCENARIOS is not set")
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	ran := 0
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		ran++
		t.Run(e.Name(), func(t *testing.T) {
			checkScenario(t, loadScenarioDir(t, filepath.Join(root, e.Name())))
		})
	}
	if ran == 0 {
		t.Fatalf("no scenarios in %s", root)
	}
}

func checkScenario(t *testing.T, sc scenario) {
	t.Helper()
	report, err := Verify(context.Background(), sc.bundle, sc.options(t, MemoryState(sc.state)))
	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	codes := []string{}
	seen := map[string]bool{}
	for _, f := range report.Findings {
		if !seen[f.Code] {
			seen[f.Code] = true
			codes = append(codes, f.Code)
		}
	}
	sort.Strings(codes)
	want := sc.expected.Codes
	if want == nil {
		want = []string{}
	}
	var cll *expectedCLL
	if report.CLL != nil {
		cll = &expectedCLL{Count: report.CLL.Count, LastSeq: report.CLL.LastSeq}
	}
	if report.OK != sc.expected.OK || report.Counts != sc.expected.Counts || report.Signatures != sc.expected.Signatures ||
		report.Capsules != sc.expected.Capsules || !reflect.DeepEqual(cll, sc.expected.CLL) || !reflect.DeepEqual(codes, want) {
		t.Fatalf("got ok=%v counts=%+v signatures=%+v capsules=%+v cll=%s codes=%v\nwant ok=%v counts=%+v signatures=%+v capsules=%+v cll=%s codes=%v\nfindings: %+v",
			report.OK, report.Counts, report.Signatures, report.Capsules, normalize(t, cll), codes,
			sc.expected.OK, sc.expected.Counts, sc.expected.Signatures, sc.expected.Capsules, normalize(t, sc.expected.CLL), want, report.Findings)
	}
	checkDiffs := func(expected map[string]json.RawMessage, pick func(RecordResult) []FieldDiff) {
		for id, diff := range expected {
			var got []FieldDiff
			for _, r := range report.Records {
				if r.ID == id {
					got = pick(r)
				}
			}
			var wantDiff any
			if err := json.Unmarshal(diff, &wantDiff); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(normalize(t, got), wantDiff) {
				t.Fatalf("diff for %s: got %s", id, normalize(t, got))
			}
		}
	}
	checkDiffs(sc.expected.SignedDiffs, func(r RecordResult) []FieldDiff { return r.SignedDiff })
	checkDiffs(sc.expected.CapsuleDiffs, func(r RecordResult) []FieldDiff { return r.CapsuleDiff })
	if sc.expected.Replay != nil {
		checkReplay(t, sc)
	}
	for id, diff := range sc.expected.Diffs {
		var got []FieldDiff
		for _, r := range report.Records {
			if r.ID == id {
				got = r.Diff
			}
		}
		var wantDiff any
		if err := json.Unmarshal(diff, &wantDiff); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(normalize(t, got), wantDiff) {
			t.Fatalf("diff for %s: got %s", id, normalize(t, got))
		}
	}
}

func TestSavesVerifiedCheckpointsOnce(t *testing.T) {
	sc := loadScenario(t, "pass")
	state := MemoryState(nil)
	for run := 0; run < 2; run++ {
		report, err := Verify(context.Background(), sc.bundle, sc.options(t, state))
		if err != nil || !report.OK {
			t.Fatalf("run %d: ok=%v err=%v findings=%+v", run, report != nil && report.OK, err, report)
		}
	}
	saved, _ := state.Load(StateKey(sc.bundle.Manifest.Bucket, sc.bundle.Manifest.Generation, sc.bundle.Manifest.Stream))
	if len(saved.Checkpoints) != 5 || saved.Checkpoints["2"] != sc.bundle.Manifest.Checkpoints[1].SHA256 {
		t.Fatalf("saved %+v", saved.Checkpoints)
	}
}

func TestDoesNotSaveAFailedCheckpoint(t *testing.T) {
	sc := loadScenario(t, "chain_broken")
	state := MemoryState(nil)
	if _, err := Verify(context.Background(), sc.bundle, sc.options(t, state)); err != nil {
		t.Fatal(err)
	}
	saved, _ := state.Load(StateKey(sc.bundle.Manifest.Bucket, sc.bundle.Manifest.Generation, sc.bundle.Manifest.Stream))
	if _, ok := saved.Checkpoints["5"]; ok || len(saved.Checkpoints) != 4 {
		t.Fatalf("saved %+v", saved.Checkpoints)
	}
}

func TestFileStateRoundTrip(t *testing.T) {
	sc := loadScenario(t, "pass")
	path := filepath.Join(t.TempDir(), "nested", "state.json")
	if _, err := Verify(context.Background(), sc.bundle, sc.options(t, FileState(path))); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("state file mode %v", info.Mode().Perm())
	}
	var file stateFile
	raw, _ := os.ReadFile(path)
	if err := json.Unmarshal(raw, &file); err != nil || file.Format != 1 || len(file.Streams) != 1 {
		t.Fatalf("state file %s", raw)
	}
	// A rewritten checkpoint is caught against the saved file on the next run.
	changed := loadScenario(t, "pass")
	for i := range changed.s3.entries {
		if strings.HasSuffix(changed.s3.entries[i].Key, "000000000002.json") {
			changed.s3.entries[i].Body = strings.Replace(changed.s3.entries[i].Body, `"kind":"records"`, `"kind":"records" `, 1)
		}
	}
	report, err := Verify(context.Background(), changed.bundle, changed.options(t, FileState(path)))
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, f := range report.Findings {
		found = found || f.Code == CodeSavedCheckpointChanged
	}
	if !found || report.OK {
		t.Fatalf("want saved_checkpoint_changed, got %+v", report.Findings)
	}
}

// TestSelectionReport: a selection bundle says once, as a note naming no
// checkpoint and no record, that it cannot be shown to be complete, and its
// PASSED line says nothing about records outside it.
func TestSelectionReport(t *testing.T) {
	sc := loadScenario(t, "selection_bundle")
	report, err := Verify(context.Background(), sc.bundle, sc.options(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	var found []Finding
	for _, f := range report.Findings {
		if f.Code == CodeSelection {
			found = append(found, f)
		}
	}
	if len(found) != 1 {
		t.Fatalf("want one selection finding, got %+v", report.Findings)
	}
	f := found[0]
	if f.Fails || f.Severity != SeverityInfo || f.Seq != nil || f.RecordID != nil || f.KeyID != nil || f.Message != SelectionMessage {
		t.Fatalf("selection finding %+v", f)
	}
	var buf bytes.Buffer
	if err := report.WriteText(&buf); err != nil {
		t.Fatal(err)
	}
	text := buf.String()
	for _, want := range []string{
		"notes\n  " + SelectionMessage + "\n",
		"PASSED: no record this selection holds changed after its checkpoint",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("report text lacks %q:\n%s", want, text)
		}
	}
	if strings.Contains(text, "disappeared") {
		t.Fatalf("a selection's report claims nothing about records it does not hold:\n%s", text)
	}
}

// TestManifestSelectionShape: an absent or null selection is none, an object
// is one, and any other value makes the manifest malformed.
func TestManifestSelectionShape(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(scenarioDir, "selection_bundle", "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, value string
		has, bad    bool
	}{
		{"absent", "", false, false},
		{"null", "null", false, false},
		{"object", `{"kind":"commit","repository":"acme/api","sha":"9f2c4e1d0b7a65f3c2e1d0b7a65f3c2e1d0b7a65","summary":"change.json"}`, true, false},
		{"gitlab object", `{"kind":"change","forge":"gitlab","host":"gitlab.com","repository":"acme/platform/api","pull_request":12,"summary":"change.json"}`, true, false},
		{"empty object", `{}`, true, false},
		{"string", `"change"`, true, true},
		{"array", `[{"kind":"change"}]`, true, true},
		{"number", `7`, true, true},
		{"false", `false`, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var members map[string]json.RawMessage
			if err := json.Unmarshal(raw, &members); err != nil {
				t.Fatal(err)
			}
			delete(members, "selection")
			if tc.value != "" {
				members["selection"] = json.RawMessage(tc.value)
			}
			changed, _ := json.Marshal(members)
			var m Manifest
			if err := json.Unmarshal(changed, &m); err != nil {
				t.Fatal(err)
			}
			if got := m.HasSelection(); got != tc.has {
				t.Fatalf("HasSelection() = %v, want %v", got, tc.has)
			}
			err := ValidateManifest(&m)
			if tc.bad {
				if err == nil || err.Error() != "manifest.json: selection is not an object" {
					t.Fatalf("want selection is not an object, got %v", err)
				}
			} else if err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestReportShape(t *testing.T) {
	sc := loadScenario(t, "record_changed")
	report, err := Verify(context.Background(), sc.bundle, sc.options(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	c := report.Checkpoints
	if c.Count != 5 || *c.FirstUploadedAt != "2026-11-10T00:17:04.000Z" || *c.LastUploadedAt != "2026-11-10T04:17:04.000Z" ||
		*c.EarliestLockExpiry != "2026-11-11T01:17:04.000Z" || c.ByKind != (KindCounts{Records: 3, Disposal: 1, Heartbeat: 1}) {
		t.Fatalf("checkpoints %+v", c)
	}
	var buf bytes.Buffer
	if err := report.WriteText(&buf); err != nil {
		t.Fatal(err)
	}
	text := buf.String()
	for _, want := range []string{
		`response_level is "allow", was checkpointed as "block"`,
		"TAMPERED", "FAILED: 1 problem.",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("report text lacks %q:\n%s", want, text)
		}
	}
	// The JSON matches the TypeScript report's field names.
	var decoded map[string]any
	raw, _ := json.Marshal(report)
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"ok", "stream", "checkpoints", "counts", "records", "findings"} {
		if _, ok := decoded[field]; !ok {
			t.Fatalf("report JSON lacks %q", field)
		}
	}
	records := decoded["records"].([]any)
	first := records[0].(map[string]any)
	for _, field := range []string{"id", "status", "seq", "uploaded_at", "record", "codes"} {
		if _, ok := first[field]; !ok {
			t.Fatalf("record JSON lacks %q: %v", field, first)
		}
	}
	finding := decoded["findings"].([]any)[0].(map[string]any)
	for _, field := range []string{"code", "fails", "severity", "seq", "record_id", "message"} {
		if _, ok := finding[field]; !ok {
			t.Fatalf("finding JSON lacks %q", field)
		}
	}
}

func TestMissingRecordExplainsTheAnnouncementDelay(t *testing.T) {
	sc := loadScenario(t, "record_missing")
	report, err := Verify(context.Background(), sc.bundle, sc.options(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	_ = report.WriteText(&buf)
	if !strings.Contains(buf.String(), "first hourly checkpoint after it") {
		t.Fatalf("no announcement note:\n%s", buf.String())
	}
}

func TestExpiredLinksStopVerification(t *testing.T) {
	sc := loadScenario(t, "pass")
	opts := sc.options(t, nil)
	opts.HTTPClient = &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		return respond(req, http.StatusForbidden, nil, "<Error><Code>AccessDenied</Code></Error>"), nil
	})}
	_, err := Verify(context.Background(), sc.bundle, opts)
	if err == nil || !strings.Contains(err.Error(), "HTTP 403") || !strings.Contains(err.Error(), "expire") {
		t.Fatalf("err = %v", err)
	}
}

func TestRedirectsAreRefused(t *testing.T) {
	sc := loadScenario(t, "pass")
	opts := sc.options(t, nil)
	listing := sc.s3
	opts.HTTPClient = &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/" {
			return listing.RoundTrip(req)
		}
		h := http.Header{}
		h.Set("Location", "https://evil.example.com/x")
		return respond(req, http.StatusFound, h, ""), nil
	})}
	report, err := Verify(context.Background(), sc.bundle, opts)
	if err != nil {
		t.Fatal(err)
	}
	if report.OK {
		t.Fatal("a redirected checkpoint read passed")
	}
	// A redirected key read leaves the key untrusted, so its signatures go
	// unchecked rather than counting.
	allowed := map[string]bool{
		CodeCheckpointUnreadable: true, CodeRecordUnlisted: true,
		CodeKeyInvalid: true, CodeSignatureKeyUnknown: true,
	}
	for _, f := range report.Findings {
		if !allowed[f.Code] {
			t.Fatalf("unexpected finding %+v", f)
		}
	}
	if report.Signatures.Valid != 0 {
		t.Fatalf("signatures counted with a redirected key read: %+v", report.Signatures)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestEvidenceLayerReportShape(t *testing.T) {
	render := func(name string) (*Report, string, map[string]any) {
		sc := loadScenario(t, name)
		report, err := Verify(context.Background(), sc.bundle, sc.options(t, nil))
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		if err := report.WriteText(&buf); err != nil {
			t.Fatal(err)
		}
		var decoded map[string]any
		raw, _ := json.Marshal(report)
		if err := json.Unmarshal(raw, &decoded); err != nil {
			t.Fatal(err)
		}
		return report, buf.String(), decoded
	}

	report, text, decoded := render("evidence_pass")
	for _, want := range []string{
		"\nAgent Action Capsules\n", "VALID          8  stated by the Verifier",
		"cll          logs spellguard.audit/00000000-0000-4000-8000-0000000000a0/00000000-0000-4000-8000-0000000000b0/<first seq>, 3 checkpoints read; checkpoint 5 has MMR size ",
		"stated as a capsule.",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("report text lacks %q:\n%s", want, text)
		}
	}
	cll, ok := decoded["cll"].(map[string]any)
	if !ok {
		t.Fatalf("report JSON has no cll: %v", decoded["cll"])
	}
	for _, field := range []string{"log_id", "count", "last_seq", "mmr_size", "root"} {
		if _, ok := cll[field]; !ok {
			t.Fatalf("cll JSON lacks %q", field)
		}
	}
	if _, ok := decoded["capsules"].(map[string]any)["valid"]; !ok {
		t.Fatalf("report JSON has no capsule counts")
	}
	stated := 0
	for _, r := range report.Records {
		if r.Capsule == CapsuleValid && r.CapsuleID != nil && hex64.MatchString(*r.CapsuleID) {
			stated++
		}
	}
	if stated != report.Capsules.Valid || stated == 0 {
		t.Fatalf("%d records name their capsule, %d capsules are valid", stated, report.Capsules.Valid)
	}

	_, text, decoded = render("capsule_field_mismatch")
	if !strings.Contains(text, `operator is "00000000-0000-4000-8000-0000000000b0", was stated as "00000000-0000-4000-8000-0000000000b1"`) {
		t.Fatalf("report text lacks the capsule diff:\n%s", text)
	}
	found := false
	for _, r := range decoded["records"].([]any) {
		_, has := r.(map[string]any)["capsule_diff"]
		found = found || has
	}
	if !found {
		t.Fatal("no record JSON has a capsule_diff")
	}

	if _, text, _ = render("cll_root_mismatch"); !strings.Contains(text, "  CLL        CLL checkpoint ") {
		t.Fatalf("a CLL problem is not labelled CLL:\n%s", text)
	}
	if _, _, decoded = render("pass"); decoded["cll"] != nil {
		t.Fatalf("an export without CLL checkpoints reports cll %v", decoded["cll"])
	}
}
