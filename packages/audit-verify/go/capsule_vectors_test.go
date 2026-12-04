// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"testing"
)

// The capsule draft's own conformance vectors (testdata/aac-vectors, see its
// README), run through the checks the audit checker uses for capsules: the
// strict JSON reader, JCS, the capsule ID, and the Producer Envelope.

const aacVectors = "../testdata/aac-vectors"

type aacFinding struct {
	Check    *int   `json:"check"`
	Code     string `json:"code"`
	Severity string `json:"severity"`
}

type aacExpected struct {
	Kind                string            `json:"kind"`
	OK                  *bool             `json:"ok"`
	CapsuleIDRecomputed *string           `json:"capsule_id_recomputed"`
	CanonicalPreimages  map[string]string `json:"canonical_preimages"`
	SameCapsuleIDAs     string            `json:"same_capsule_id_as"`
	Findings            []aacFinding      `json:"findings"`
	Results             []struct {
		OK                  bool         `json:"ok"`
		CapsuleIDRecomputed *string      `json:"capsule_id_recomputed"`
		Findings            []aacFinding `json:"findings"`
	} `json:"results"`
}

// readerCodes are the Class 1 failures the strict reader and capsule ID
// themselves decide: a capsule failing one has no capsule ID.
var readerCodes = map[string]bool{
	"float_in_digest_field":             true,
	"unsafe_integer_in_digest_field":    true,
	"unsupported_format_version":        true,
	"canonicalization_id_missing":       true,
	"canonicalization_id_not_string":    true,
	"canonicalization_profile_mismatch": true,
}

// unimplementedClass1 are the Class 1 failures the audit checker does not
// check, by the category the README lists. Spellguard's capsule profile
// (SPEC.md, "The capsule") fixes disposition and assurance and forbids every
// other member these rules read, so a capsule that passes the profile check
// never reaches them.
var unimplementedClass1 = map[string]string{
	"confirmed_without_response":          "effects",
	"verdict_effect_conflict":             "effects",
	"effect_attestation_missing":          "effects",
	"effect_attestation_present":          "effects",
	"reference_malformed":                 "references",
	"references_malformed":                "references",
	"reference_log_coordinates_malformed": "references",
	"reference_duplicates_chain_parent":   "references",
	"block_not_object":                    "provenance and reasoning blocks",
	"provenance_not_string":               "provenance and reasoning blocks",
	"domain_not_string":                   "provenance and reasoning blocks",
	"retention_empty":                     "retention declarations",
	"field_not_object":                    "retention declarations",
	"missing_required_field":              "retention declarations",
	"field_not_string":                    "types of members outside the profile",
	"approver_invalid":                    "types of members outside the profile",
}

func readJSONFile(t *testing.T, path string, into any) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, into); err != nil {
		t.Fatalf("%s: %v", path, err)
	}
}

func caseDirs(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range entries {
		if entry.IsDir() {
			names = append(names, entry.Name())
		}
	}
	return names
}

// checkIndex checks that a vector set's vectors.json lists exactly its case
// directories, so no case is silently left out.
func checkIndex(t *testing.T, dir string, names []string) {
	t.Helper()
	var index struct {
		Count int `json:"count"`
		Cases []struct {
			Name string `json:"name"`
		} `json:"cases"`
	}
	readJSONFile(t, filepath.Join(dir, "vectors.json"), &index)
	var listed []string
	for _, c := range index.Cases {
		listed = append(listed, c.Name)
	}
	sort.Strings(listed)
	if index.Count != len(names) || !slices.Equal(listed, names) {
		t.Fatalf("%s: vectors.json lists %d cases (count %d), the directory has %d", dir, len(listed), index.Count, len(names))
	}
}

func errorCodes(findings []aacFinding) []string {
	var codes []string
	for _, f := range findings {
		if f.Severity == "error" {
			codes = append(codes, f.Code)
		}
	}
	return codes
}

func capsuleErrorCode(err error) string {
	if e, ok := err.(*capsuleError); ok {
		return e.code
	}
	return ""
}

func TestAACCapsuleVectors(t *testing.T) {
	dir := filepath.Join(aacVectors, "capsule")
	names := caseDirs(t, dir)
	checkIndex(t, dir, names)
	expected := map[string]aacExpected{}
	for _, name := range names {
		var e aacExpected
		readJSONFile(t, filepath.Join(dir, name, "expected.json"), &e)
		expected[name] = e
	}

	var identity, preimages, rejected, mismatches, accepted int
	skipped := map[string][]string{}
	for _, name := range names {
		e := expected[name]
		input, err := os.ReadFile(filepath.Join(dir, name, "input.json"))
		if err != nil {
			t.Fatal(err)
		}
		t.Run(name, func(t *testing.T) {
			if e.Results != nil {
				// A store case: a ledger of capsules. Each capsule's identity
				// is checked; the chain semantics across them are not.
				value, err := readStrictJSON(input)
				if err != nil {
					t.Fatalf("reading the ledger: %v", err)
				}
				ledger, _ := value.(map[string]any)["ledger"].([]any)
				if len(ledger) != len(e.Results) {
					t.Fatalf("%d capsules, %d results", len(ledger), len(e.Results))
				}
				for i, item := range ledger {
					capsule := item.(map[string]any)
					preimage, err := capsuleIDPreimage(capsule)
					if err != nil {
						t.Fatalf("ledger[%d]: %v", i, err)
					}
					sum := sha256.Sum256(preimage)
					if got := hex.EncodeToString(sum[:]); e.Results[i].CapsuleIDRecomputed == nil || got != *e.Results[i].CapsuleIDRecomputed {
						t.Fatalf("ledger[%d]: capsule ID %s, want %v", i, got, e.Results[i].CapsuleIDRecomputed)
					}
					identity++
					if want, ok := e.CanonicalPreimages[fmt.Sprintf("ledger[%d].capsule_id", i)]; ok {
						if string(preimage) != want {
							t.Fatalf("ledger[%d]: JCS\n got %s\nwant %s", i, preimage, want)
						}
						preimages++
					}
				}
				skipped["chains and store (a store of capsules)"] = append(skipped["chains and store (a store of capsules)"], name)
				return
			}

			capsule, id, err := readCapsule(input)
			codes := errorCodes(e.Findings)
			if e.CapsuleIDRecomputed == nil {
				// The draft's reference recomputes no ID: the reader must refuse
				// the capsule for the same rule.
				code := capsuleErrorCode(err)
				if err == nil || !readerCodes[code] || !slices.Contains(codes, code) {
					t.Fatalf("readCapsule = %v (code %q); the vector fails with %v", err, code, codes)
				}
				rejected++
				return
			}
			if err != nil {
				t.Fatalf("readCapsule: %v", err)
			}
			if id != *e.CapsuleIDRecomputed {
				t.Fatalf("capsule ID %s, want %s", id, *e.CapsuleIDRecomputed)
			}
			identity++
			if want, ok := e.CanonicalPreimages["capsule_id"]; ok {
				preimage, _ := capsuleIDPreimage(capsule)
				if string(preimage) != want {
					t.Fatalf("JCS\n got %s\nwant %s", preimage, want)
				}
				preimages++
			}
			if other := e.SameCapsuleIDAs; other != "" {
				if want := expected[other].CapsuleIDRecomputed; want == nil || id != *want {
					t.Fatalf("capsule ID %s differs from %s's", id, other)
				}
			}

			// Check 2 compares the carried capsule_id with the recomputed one.
			carriedID, _ := capsule["capsule_id"].(string)
			mismatch := slices.Contains(codes, "capsule_id_mismatch")
			if (carriedID != id) != mismatch {
				t.Fatalf("carried capsule_id %s, recomputed %s, the vector's check 2 mismatch is %v", carriedID, id, mismatch)
			}
			var others []string
			for _, code := range codes {
				if code == "capsule_id_mismatch" {
					continue
				}
				category, known := unimplementedClass1[code]
				if !known {
					t.Fatalf("the vector fails with %q, a rule this test does not classify", code)
				}
				others = append(others, category)
			}
			if len(others) == 0 {
				// No failure outside checks 1 and 2: the vector's verdict is
				// the identity check's. An ok vector's other Class 1 rules are
				// not run here, only found not to fail it.
				if mismatch {
					mismatches++
				} else {
					accepted++
				}
				return
			}
			slices.Sort(others)
			category := strings.Join(slices.Compact(others), ", ")
			skipped[category] = append(skipped[category], name)
		})
	}
	total := 0
	for category, cases := range skipped {
		total += len(cases)
		t.Logf("verdict not checked (%s): %d vectors", category, len(cases))
	}
	t.Logf("%d capsule vectors: %d capsule IDs recomputed (%d JCS preimages compared); %d refused by the reader as the vector requires; %d refused for a carried capsule_id that does not recompute; %d ok vectors accepted; %d verdicts resting on rules not checked here",
		len(names), identity, preimages, rejected, mismatches, accepted, total)
}

func TestAACProducerEnvelopeVectors(t *testing.T) {
	dir := filepath.Join(aacVectors, "producer-envelope")
	names := caseDirs(t, dir)
	checkIndex(t, dir, names)
	for _, name := range names {
		t.Run(name, func(t *testing.T) {
			var want struct {
				OK           bool     `json:"ok"`
				FindingCodes []string `json:"finding_codes"`
				PublicKeyHex *string  `json:"public_key_hex"`
			}
			readJSONFile(t, filepath.Join(dir, name, "expected.json"), &want)
			id, err := os.ReadFile(filepath.Join(dir, name, "capsule_id.txt"))
			if err != nil {
				t.Fatal(err)
			}
			envelope, err := os.ReadFile(filepath.Join(dir, name, "envelope.cose"))
			if err != nil {
				t.Fatal(err)
			}
			got := verifyProducerEnvelope(strings.TrimSpace(string(id)), envelope)
			if (got.code == "") != want.OK {
				t.Fatalf("ok = %v (%s: %s), want %v", got.code == "", got.code, got.detail, want.OK)
			}
			if want.OK {
				if want.PublicKeyHex == nil || hex.EncodeToString(got.publicKey) != *want.PublicKeyHex {
					t.Fatalf("public key %x, want %v", got.publicKey, want.PublicKeyHex)
				}
				return
			}
			if len(want.FindingCodes) != 1 || got.code != want.FindingCodes[0] || got.publicKey != nil {
				t.Fatalf("code %q (%s), want %v", got.code, got.detail, want.FindingCodes)
			}
		})
	}
	t.Logf("%d Producer Envelope vectors", len(names))
}

func TestAACJSONNestingVectors(t *testing.T) {
	var vectors struct {
		MaxNestingDepth int `json:"max_nesting_depth"`
		Cases           []struct {
			ID        string  `json:"id"`
			JSON      string  `json:"json"`
			Depth     int     `json:"depth"`
			Accept    bool    `json:"accept"`
			JCSSHA256 *string `json:"jcs_sha256"`
		} `json:"cases"`
	}
	readJSONFile(t, filepath.Join(aacVectors, "json-nesting", "cases.json"), &vectors)
	if vectors.MaxNestingDepth != maxJSONDepth || len(vectors.Cases) == 0 {
		t.Fatalf("max_nesting_depth %d, %d cases", vectors.MaxNestingDepth, len(vectors.Cases))
	}
	for _, c := range vectors.Cases {
		t.Run(c.ID, func(t *testing.T) {
			value, err := readStrictJSON([]byte(c.JSON))
			if !c.Accept {
				if capsuleErrorCode(err) != "json_too_deep" {
					t.Fatalf("depth %d: readStrictJSON = %v, want json_too_deep", c.Depth, err)
				}
				return
			}
			if err != nil {
				t.Fatalf("depth %d: %v", c.Depth, err)
			}
			text, err := appendJCS(nil, value)
			if err != nil {
				t.Fatal(err)
			}
			sum := sha256.Sum256(text)
			if string(text) != c.JSON || c.JCSSHA256 == nil || hex.EncodeToString(sum[:]) != *c.JCSSHA256 {
				t.Fatalf("JCS of the case is not its own text, or its SHA-256 is not %v", c.JCSSHA256)
			}
		})
	}
	t.Logf("%d JSON nesting vectors", len(vectors.Cases))
}
