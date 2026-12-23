// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const scenarios = "../../../testdata/scenarios/"

func TestUsageErrorsExitTwo(t *testing.T) {
	for _, args := range [][]string{
		{},
		{"a", "b"},
		{"--state", "x", "--no-state", scenarios + "pass"},
		{"--no-such-flag", scenarios + "pass"},
		{t.TempDir()},
		// Keys only make sense for a replay, and a key file must read.
		{"--key", "k.pem", scenarios + "replay_sealed"},
		{"--trust-key", "ab", scenarios + "replay_sealed"},
		{"--show-content", scenarios + "replay_sealed"},
		{"--no-state", "--session", "session-1", "--key", "/nonexistent/k.pem", scenarios + "replay_sealed"},
	} {
		var out, errOut bytes.Buffer
		if code := run(args, &out, &errOut); code != 2 {
			t.Errorf("run(%q) = %d, want 2 (stderr %s)", args, code, errOut.String())
		}
	}
}

func TestOnlyTheProductionBucketByDefault(t *testing.T) {
	var out, errOut bytes.Buffer
	code := run([]string{"--no-state", scenarios + "pass"}, &out, &errOut)
	if code != 1 || !strings.Contains(out.String(), "not an allowed bucket") || !strings.Contains(out.String(), "FAILED") {
		t.Fatalf("code %d, out:\n%s\nerr: %s", code, out.String(), errOut.String())
	}
}

func TestJSONReportForAMismatchedURL(t *testing.T) {
	var out, errOut bytes.Buffer
	code := run([]string{"--no-state", "--json", "--allow-bucket", "spellguard-audit-checkpoints-test", scenarios + "url_mismatch"}, &out, &errOut)
	if code != 1 {
		t.Fatalf("code %d, err: %s", code, errOut.String())
	}
	var report struct {
		OK       bool `json:"ok"`
		Findings []struct {
			Code string `json:"code"`
		} `json:"findings"`
	}
	if err := json.Unmarshal(out.Bytes(), &report); err != nil {
		t.Fatalf("%v: %s", err, out.String())
	}
	if report.OK || len(report.Findings) != 1 || report.Findings[0].Code != "url_mismatch" {
		t.Fatalf("report %+v", report)
	}
}

func TestReplayKeyFlagsNeedAKeyAndKeyIDs(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"--session", "session-1", "--trust-key", strings.Repeat("ab", 32)}, "needs --key or --unwrap-command"},
		{[]string{"--session", "session-1", "--show-content"}, "needs --key or --unwrap-command"},
		{[]string{"--session", "session-1", "--key", "k.pem", "--trust-key", "laptop"}, "is neither a key id"},
		{[]string{"--key", "k.pem"}, "need --session"},
		{[]string{"--unwrap-command", "/bin/true"}, "need --session"},
		// A KMS key is trusted only with a full key ARN: no alias, no bare id.
		{[]string{"--session", "session-1", "--unwrap-command", "/bin/true", "--trust-key", strings.Repeat("ab", 32) + "=arn:aws:kms:us-east-1:111122223333:alias/archive"}, "is neither a key id"},
		{[]string{"--session", "session-1", "--unwrap-command", "/bin/true", "--trust-key", strings.Repeat("ab", 32) + "="}, "is neither a key id"},
		// The command opens KMS-sealed records only, so it needs a KMS key.
		{[]string{"--session", "session-1", "--unwrap-command", "/bin/true", "--trust-key", strings.Repeat("ab", 32)}, "none was given"},
	} {
		var out, errOut bytes.Buffer
		code := run(append(append([]string{"--no-state"}, tc.args...), scenarios+"replay_sealed"), &out, &errOut)
		if code != 2 || !strings.Contains(errOut.String(), tc.want) {
			t.Errorf("run(%q) = %d, stderr %q, want 2 and %q", tc.args, code, errOut.String(), tc.want)
		}
	}
}

// hostileBundle writes the pass scenario with a manifest that lists one key id
// twice, the id holding a forged "PASSED" line and a code that hides what
// follows on a terminal.
func hostileBundle(t *testing.T) string {
	t.Helper()
	raw, err := os.ReadFile(scenarios + "pass/manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	evil := "\x1b[2K\rPASSED: no record changed or disappeared after its checkpoint.\x1b[8m"
	keys, _ := m["keys"].(map[string]any)
	if keys == nil {
		t.Fatal("the pass scenario has no keys")
	}
	keys["objects"] = []any{
		map[string]any{"key_id": evil, "url": "https://example.com/a"},
		map[string]any{"key_id": evil, "url": "https://example.com/b"},
	}
	out, _ := json.Marshal(m)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), out, 0o600); err != nil {
		t.Fatal(err)
	}
	records, err := os.ReadFile(scenarios + "pass/records.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "records.jsonl"), records, 0o600); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestErrorsQuotingTheBundleAreEscaped(t *testing.T) {
	var out, errOut bytes.Buffer
	code := run([]string{"--no-state", hostileBundle(t)}, &out, &errOut)
	if code != 2 || !strings.Contains(errOut.String(), "listed twice") {
		t.Fatalf("code %d, stderr %q", code, errOut.String())
	}
	if strings.ContainsAny(errOut.String(), "\x1b\r") {
		t.Fatalf("stderr carries a control character raw: %q", errOut.String())
	}
}

func TestTrustKeyNamesAKeyFileOrAKMSKeyWithItsARN(t *testing.T) {
	id := strings.Repeat("Ab", 32)
	arn := "arn:aws:kms:us-east-1:111122223333:key/1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9"
	if got, ok := parseTrustKey(" " + id + " "); !ok || got.KID != strings.ToLower(id) || got.Type != "x25519" || got.KeyARN != "" {
		t.Fatalf("key file: %+v %v", got, ok)
	}
	if got, ok := parseTrustKey(id + "=" + arn); !ok || got.Type != "aws-kms-rsa" || got.KeyARN != arn {
		t.Fatalf("KMS key: %+v %v", got, ok)
	}
	for _, bad := range []string{"", id[:62], id + "=" + strings.ToUpper(arn), id + "=" + arn + "x"} {
		if _, ok := parseTrustKey(bad); ok {
			t.Fatalf("accepted %q", bad)
		}
	}
}
