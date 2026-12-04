// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// The Checkpointed Local Log's own conformance vectors (testdata/cll-vectors,
// see its README).

const cllVectors = "../testdata/cll-vectors"

func mustHex(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(s)
	if err != nil {
		t.Fatalf("%q: %v", s, err)
	}
	return b
}

func hexList(t *testing.T, list []string) [][]byte {
	out := make([][]byte, len(list))
	for i, s := range list {
		out[i] = mustHex(t, s)
	}
	return out
}

func hexOf(list [][]byte) []string {
	out := make([]string, len(list))
	for i, b := range list {
		out[i] = hex.EncodeToString(b)
	}
	return out
}

// mmrState is an MMR's size, peaks and root after some leaves.
type mmrState struct {
	size  uint64
	peaks [][]byte
	root  [32]byte
}

// buildMMR appends values in turn and returns the state after each count of
// leaves, from 0.
func buildMMR(values [][32]byte) []mmrState {
	var m cllMMR
	states := []mmrState{{root: m.root()}}
	for _, v := range values {
		m.append(v)
		states = append(states, mmrState{size: m.size, peaks: m.peakHashes(), root: m.root()})
	}
	return states
}

func TestCLLMMRVectors(t *testing.T) {
	var vectors struct {
		LeafIdentity struct {
			Template string `json:"template"`
		} `json:"leaf_identity"`
		Count int `json:"count"`
		Cases []struct {
			Name        string         `json:"name"`
			Kind        string         `json:"kind"`
			Expect      *bool          `json:"expect"`
			LeafCount   int            `json:"leaf_count"`
			LeafCountA  int            `json:"leaf_count_a"`
			LeafCountB  int            `json:"leaf_count_b"`
			Size        uint64         `json:"size"`
			SizeA       uint64         `json:"size_a"`
			SizeB       uint64         `json:"size_b"`
			LeafIndex   uint64         `json:"leaf_index"`
			FromIndex   uint64         `json:"from_index"`
			ToIndex     uint64         `json:"to_index"`
			RootHex     string         `json:"root_hex"`
			RootAHex    string         `json:"root_a_hex"`
			RootBHex    string         `json:"root_b_hex"`
			BodyDigest  string         `json:"body_digest_hex"`
			BodyDigests []string       `json:"body_digests"`
			Proof       map[string]any `json:"proof"`
		} `json:"cases"`
	}
	readJSONFile(t, filepath.Join(cllVectors, "mmr-conformance-vectors", "vectors.json"), &vectors)
	if vectors.Count != len(vectors.Cases) {
		t.Fatalf("count %d, %d cases", vectors.Count, len(vectors.Cases))
	}
	var leaves [][32]byte
	for seq := 1; seq <= 7; seq++ {
		leaves = append(leaves, sha256.Sum256([]byte(strings.ReplaceAll(vectors.LeafIdentity.Template, "{seq}", fmt.Sprint(seq)))))
	}
	states := buildMMR(leaves)
	strings1 := func(v any) []string {
		var out []string
		for _, s := range v.([]any) {
			out = append(out, s.(string))
		}
		return out
	}
	counts := map[string]int{}
	for _, c := range vectors.Cases {
		expect := c.Expect == nil || *c.Expect
		t.Run(c.Name, func(t *testing.T) {
			counts[c.Kind]++
			switch c.Kind {
			case "root":
				s := states[c.LeafCount]
				if s.size != c.Size || hex.EncodeToString(s.root[:]) != c.RootHex {
					t.Fatalf("size %d root %x, want %d %s", s.size, s.root, c.Size, c.RootHex)
				}
			case "inclusion":
				p := c.Proof
				proof := hexList(t, strings1(p["witness"]))
				right := hexList(t, strings1(p["peaks_right"]))
				left := hexList(t, strings1(p["peaks_left"]))
				if len(right) > 0 {
					bagged := mmrRootFromPeaks(right)
					proof = append(proof, bagged[:])
				}
				for i := len(left) - 1; i >= 0; i-- {
					proof = append(proof, left[i])
				}
				root := [32]byte(mustHex(t, c.RootHex))
				if got := verifyInclusionForTest(root, c.Size, c.LeafIndex, mustHex(t, c.BodyDigest), proof); got != expect {
					t.Fatalf("inclusion verifies = %v, want %v", got, expect)
				}
				if expect && (states[c.LeafCount].root != root || hex.EncodeToString(leaves[c.LeafIndex][:]) != c.BodyDigest) {
					t.Fatal("the vector's root or leaf is not this MMR's")
				}
			case "consistency":
				p := c.Proof
				var witness [][][]byte
				for _, path := range p["witness"].([]any) {
					witness = append(witness, hexList(t, strings1(path)))
				}
				proof := mmrConsistencyProof{
					oldSize: c.SizeA, newSize: c.SizeB,
					oldPeaks: hexList(t, strings1(p["old_peaks"])), witness: witness,
					newPeaks: hexList(t, strings1(p["new_peaks"])),
				}
				rootA, rootB := [32]byte(mustHex(t, c.RootAHex)), [32]byte(mustHex(t, c.RootBHex))
				if states[c.LeafCountB].root != rootB || states[c.LeafCountA].root != rootA {
					t.Fatal("the vector's roots are not this MMR's")
				}
				if expect && (!slices.Equal(hexOf(proof.newPeaks), hexOf(states[c.LeafCountB].peaks)) ||
					!slices.Equal(hexOf(proof.oldPeaks), hexOf(states[c.LeafCountA].peaks))) {
					t.Fatal("the vector's peaks are not this MMR's")
				}
				got := verifyMMRConsistency(rootA, rootB, proof)
				if c.SizeA == 0 {
					// CLL's verifiers refuse an empty old MMR (a log's first
					// checkpoint carries no proof); the vector pins only the
					// empty proof's shape, checked above.
					if got || len(proof.oldPeaks) != 0 || len(proof.witness) != 0 {
						t.Fatalf("an empty old MMR: verifies = %v, %d old peaks", got, len(proof.oldPeaks))
					}
					counts["consistency from an empty MMR (shape only)"]++
					return
				}
				if got != expect {
					t.Fatalf("consistency verifies = %v, want %v", got, expect)
				}
			case "range":
				p := c.Proof
				root := [32]byte(mustHex(t, c.RootHex))
				if got := verifyRangeForTest(root, c.Size, c.FromIndex, c.ToIndex, hexList(t, c.BodyDigests), hexList(t, strings1(p["witness"]))); got != expect {
					t.Fatalf("range verifies = %v, want %v", got, expect)
				}
				if expect && states[c.LeafCount].root != root {
					t.Fatal("the vector's root is not this MMR's")
				}
			default:
				t.Fatalf("unknown kind %q", c.Kind)
			}
		})
	}
	t.Logf("%d MMR vectors: %v", len(vectors.Cases), counts)
}

// verifyInclusionForTest and verifyRangeForTest check the MMR vectors'
// inclusion and range proofs with the production leaf, parent and peak
// arithmetic. The audit checker itself rebuilds the whole MMR and never
// checks either proof, so these live only in the tests.
func verifyInclusionForTest(root [32]byte, size, leafIndex uint64, value []byte, proof [][]byte) bool {
	leaves, ok := mmrLeafCount(size)
	if !ok || leafIndex >= leaves || size >= maxMMRSize || len(value) != 32 || !all32(proof) {
		return false
	}
	peaks := mmrPeakPositions(size)
	position := mmrNodeCount(leafIndex)
	c := mmrContainingPeak(position, peaks)
	if c < 0 {
		return false
	}
	node := mmrLeafHash(value)
	i := 0
	next := func() ([]byte, bool) {
		if i >= len(proof) {
			return nil, false
		}
		i++
		return proof[i-1], true
	}
	for _, step := range mmrPath(peaks[c], mmrHeightAt(peaks[c]), position) {
		sibling, ok := next()
		if !ok {
			return false
		}
		if step.fromRight {
			node = mmrParentHash(step.parent, sibling, node[:])
		} else {
			node = mmrParentHash(step.parent, node[:], sibling)
		}
	}
	if c < len(peaks)-1 {
		right, ok := next()
		if !ok {
			return false
		}
		node = sha256.Sum256(append(append([]byte(nil), right...), node[:]...))
	}
	for left := c - 1; left >= 0; left-- {
		peak, ok := next()
		if !ok {
			return false
		}
		node = sha256.Sum256(append(node[:], peak...))
	}
	return i == len(proof) && node == root
}

func verifyRangeForTest(root [32]byte, size, from, to uint64, bodies, witness [][]byte) bool {
	leaves, ok := mmrLeafCount(size)
	if !ok || size >= maxMMRSize || to < from || to >= leaves || uint64(len(bodies)) != to-from+1 || !all32(bodies) || !all32(witness) {
		return false
	}
	used := 0
	var rebuild func(position uint64, height int, first uint64) ([32]byte, bool)
	rebuild = func(position uint64, height int, first uint64) ([32]byte, bool) {
		span := uint64(1) << height
		if first+span-1 < from || first > to {
			if used >= len(witness) {
				return [32]byte{}, false
			}
			used++
			return [32]byte(witness[used-1]), true
		}
		if height == 0 {
			return mmrLeafHash(bodies[first-from]), true
		}
		left, ok := rebuild(position-span, height-1, first)
		if !ok {
			return [32]byte{}, false
		}
		right, ok := rebuild(position-1, height-1, first+span/2)
		if !ok {
			return [32]byte{}, false
		}
		return mmrParentHash(position, left[:], right[:]), true
	}
	var peaks [][]byte
	first := uint64(0)
	for _, position := range mmrPeakPositions(size) {
		height := mmrHeightAt(position)
		peak, ok := rebuild(position, height, first)
		if !ok {
			return false
		}
		peaks = append(peaks, peak[:])
		first += uint64(1) << height
	}
	return used == len(witness) && mmrRootFromPeaks(peaks) == root
}

func TestCLLCommitmentVectors(t *testing.T) {
	var vectors struct {
		Count int `json:"count"`
		Cases []struct {
			Name          string   `json:"name"`
			Kind          string   `json:"kind"`
			PeakHashes    []string `json:"peak_hashes"`
			CommitmentHex string   `json:"commitment_hex"`
		} `json:"cases"`
	}
	readJSONFile(t, filepath.Join(cllVectors, "commitment-conformance-vectors", "vectors.json"), &vectors)
	if vectors.Count != len(vectors.Cases) {
		t.Fatalf("count %d, %d cases", vectors.Count, len(vectors.Cases))
	}
	for _, c := range vectors.Cases {
		t.Run(c.Name, func(t *testing.T) {
			peaks, ok := decodeCLLPeaks(cborItem{major: 2, content: mustHex(t, c.CommitmentHex)})
			matches := ok && slices.Equal(hexOf(peaks), c.PeakHashes)
			switch c.Kind {
			case "positive":
				if !matches {
					t.Fatalf("decoded %v (ok %v), want %v", hexOf(peaks), ok, c.PeakHashes)
				}
			case "must-fail":
				if matches {
					t.Fatal("a must-fail commitment decodes to the peaks")
				}
			default:
				t.Fatalf("unknown kind %q", c.Kind)
			}
		})
	}
	t.Logf("%d commitment vectors", len(vectors.Cases))
}

func TestCLLCheckpointCOSEVectors(t *testing.T) {
	dir := filepath.Join(cllVectors, "checkpoint-conformance-vectors")
	type record struct {
		Name      string `json:"name"`
		LogID     string `json:"log_id"`
		MMRSize   uint64 `json:"mmr_size"`
		Root      string `json:"root"`
		PrevSize  uint64 `json:"prev_size"`
		PrevRoot  string `json:"prev_root"`
		KeyID     string `json:"key_id"`
		Timestamp string `json:"timestamp"`
		Proof     *struct {
			OldPeaks []string `json:"old_peaks"`
			NewPeaks []string `json:"new_peaks"`
		} `json:"consistency_proof"`
	}
	var records struct {
		Seed  string   `json:"signing_key_seed_hex"`
		KeyID string   `json:"key_id"`
		Cases []record `json:"cases"`
	}
	readJSONFile(t, filepath.Join(dir, "vectors.json"), &records)
	var cose struct {
		Count int `json:"count"`
		Cases []struct {
			Name           string `json:"name"`
			CheckpointCase string `json:"checkpoint_case"`
			ClaimsHex      string `json:"claims_hex"`
			COSEHex        string `json:"cose_hex"`
			Pre02COSEHex   string `json:"pre02_cose_hex"`
		} `json:"cases"`
	}
	readJSONFile(t, filepath.Join(dir, "cose-vectors.json"), &cose)
	if cose.Count != len(cose.Cases) || len(cose.Cases) != len(records.Cases) {
		t.Fatalf("%d COSE cases (count %d), %d records", len(cose.Cases), cose.Count, len(records.Cases))
	}
	public := ed25519.NewKeyFromSeed(mustHex(t, records.Seed)).Public().(ed25519.PublicKey)
	if hex.EncodeToString(public) != records.KeyID {
		t.Fatalf("the seed's public key %x is not key_id %s", public, records.KeyID)
	}
	for _, c := range cose.Cases {
		i := slices.IndexFunc(records.Cases, func(r record) bool { return r.Name == c.CheckpointCase })
		if i < 0 {
			t.Fatalf("%s: no record %s", c.Name, c.CheckpointCase)
		}
		want := records.Cases[i]
		for _, form := range []struct{ name, hex string }{{"cose_hex", c.COSEHex}, {"pre02_cose_hex", c.Pre02COSEHex}} {
			t.Run(c.Name+"/"+form.name, func(t *testing.T) {
				data := mustHex(t, form.hex)
				got, err := verifyCLLCheckpoint(data)
				if err != nil {
					t.Fatalf("verifyCLLCheckpoint: %v", err)
				}
				sign1, _ := decodeCOSESign1(data)
				if hex.EncodeToString(sign1.payload) != c.ClaimsHex {
					t.Fatal("the statement's claims are not claims_hex")
				}
				if got.logID != want.LogID || got.size != want.MMRSize || got.root != want.Root || got.previousSize != want.PrevSize ||
					got.previousRoot != want.PrevRoot || got.keyID != want.KeyID || got.timestamp != want.Timestamp ||
					!bytes.Equal(got.publicKey, public) {
					t.Fatalf("checkpoint %+v does not state the record %+v", got, want)
				}
				if want.Proof != nil && (!slices.Equal(hexOf(got.previousPeaks), want.Proof.OldPeaks) || !slices.Equal(hexOf(got.peaks), want.Proof.NewPeaks)) {
					t.Fatal("the checkpoint's peaks are not the record's consistency proof's")
				}
			})
		}
	}
	t.Logf("%d COSE checkpoint vectors, each in its current and pre-02 form", len(cose.Cases))
}

func TestCLLEd25519Vectors(t *testing.T) {
	var vectors struct {
		ED25519Count int `json:"ed25519_count"`
		COSECount    int `json:"cose_count"`
		ED25519      []struct {
			Name      string `json:"name"`
			PublicKey string `json:"public_key_hex"`
			Message   string `json:"message_hex"`
			Signature string `json:"signature_hex"`
			Valid     bool   `json:"valid"`
		} `json:"ed25519_cases"`
		COSE []struct {
			Name  string `json:"name"`
			COSE  string `json:"cose_hex"`
			Valid bool   `json:"valid"`
		} `json:"cose_cases"`
	}
	readJSONFile(t, filepath.Join(cllVectors, "checkpoint-conformance-vectors", "ed25519-vectors.json"), &vectors)
	if vectors.ED25519Count != len(vectors.ED25519) || vectors.COSECount != len(vectors.COSE) {
		t.Fatal("the counts do not match the cases")
	}
	lenient := 0
	for _, c := range vectors.ED25519 {
		t.Run("ed25519/"+c.Name, func(t *testing.T) {
			public, message, signature := mustHex(t, c.PublicKey), mustHex(t, c.Message), mustHex(t, c.Signature)
			if got := verifyEd25519Strict(public, message, signature); got != c.Valid {
				t.Fatalf("verifies = %v, want %v", got, c.Valid)
			}
			if !c.Valid && ed25519.Verify(public, message, signature) {
				lenient++ // crypto/ed25519 alone would accept it
			}
		})
	}
	for _, c := range vectors.COSE {
		t.Run("cose/"+c.Name, func(t *testing.T) {
			_, err := verifyCLLCheckpoint(mustHex(t, c.COSE))
			if (err == nil) != c.Valid {
				t.Fatalf("verifies = %v (%v), want %v", err == nil, err, c.Valid)
			}
		})
	}
	t.Logf("%d Ed25519 vectors (%d refused that crypto/ed25519 alone accepts), %d COSE checkpoint vectors", len(vectors.ED25519), lenient, len(vectors.COSE))
}
