// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"testing"
)

// testdata/cross-language/action-state-ts.json holds MMRs, CLL checkpoints,
// capsules and Producer Envelopes made by the TypeScript reference libraries
// the TypeScript audit checker uses (see the README there). The Go checks
// must reproduce and verify every one.

type crossLanguage struct {
	MMR []struct {
		Leaves int      `json:"leaves"`
		Size   uint64   `json:"size"`
		Root   string   `json:"root"`
		Peaks  []string `json:"peaks"`
	} `json:"mmr"`
	Checkpoints []struct {
		Leaves       int      `json:"leaves"`
		COSE         string   `json:"cose"`
		LogID        string   `json:"log_id"`
		Size         uint64   `json:"size"`
		Root         string   `json:"root"`
		Peaks        []string `json:"peaks"`
		PreviousSize uint64   `json:"previous_size"`
		PreviousRoot string   `json:"previous_root"`
		KeyID        string   `json:"key_id"`
		Timestamp    string   `json:"timestamp"`
	} `json:"checkpoints"`
	Capsules []struct {
		Text      string `json:"text"`
		CapsuleID string `json:"capsule_id"`
		JCS       string `json:"jcs"`
		Envelope  string `json:"envelope"`
		PublicKey string `json:"public_key"`
	} `json:"capsules"`
}

func TestCrossLanguageTypeScript(t *testing.T) {
	var fixture crossLanguage
	readJSONFile(t, "../testdata/cross-language/action-state-ts.json", &fixture)
	if len(fixture.MMR) == 0 || len(fixture.Checkpoints) == 0 || len(fixture.Capsules) == 0 {
		t.Fatal("the fixture is empty")
	}
	var leaves [][32]byte
	for i := 1; i <= 1000; i++ {
		leaves = append(leaves, sha256.Sum256([]byte(fmt.Sprintf("leaf %d", i))))
	}
	states := buildMMR(leaves)

	for _, want := range fixture.MMR {
		got := states[want.Leaves]
		if got.size != want.Size || hex.EncodeToString(got.root[:]) != want.Root || !slices.Equal(hexOf(got.peaks), want.Peaks) {
			t.Errorf("%d leaves: size %d root %x, want %d %s", want.Leaves, got.size, got.root, want.Size, want.Root)
		}
	}

	previous := mmrState{}
	for _, want := range fixture.Checkpoints {
		got, err := verifyCLLCheckpoint(mustHex(t, want.COSE))
		if err != nil {
			t.Fatalf("the checkpoint through %d leaves does not verify: %v", want.Leaves, err)
		}
		if got.logID != want.LogID || got.size != want.Size || got.root != want.Root || !slices.Equal(hexOf(got.peaks), want.Peaks) ||
			got.previousSize != want.PreviousSize || got.previousRoot != want.PreviousRoot || got.keyID != want.KeyID ||
			got.timestamp != want.Timestamp {
			t.Errorf("checkpoint through %d leaves: %+v, want %+v", want.Leaves, got, want)
		}
		// The same checkpoint, as the audit checker would compare it with
		// the MMR it builds itself.
		state := states[want.Leaves]
		if got.size != state.size || got.root != hex.EncodeToString(state.root[:]) || got.previousSize != previous.size {
			t.Errorf("checkpoint through %d leaves does not match the Go MMR", want.Leaves)
		}
		if previous.size > 0 && got.previousRoot != hex.EncodeToString(previous.root[:]) {
			t.Errorf("checkpoint through %d leaves names another previous root", want.Leaves)
		}
		previous = state
	}

	for i, want := range fixture.Capsules {
		capsule, id, err := readCapsule([]byte(want.Text))
		if err != nil {
			t.Fatalf("capsule %d: %v", i, err)
		}
		preimage, _ := capsuleIDPreimage(capsule)
		if id != want.CapsuleID || capsule["capsule_id"] != want.CapsuleID || string(preimage) != want.JCS {
			t.Errorf("capsule %d: ID %s, JCS %s; want %s, %s", i, id, preimage, want.CapsuleID, want.JCS)
		}
		outcome := verifyProducerEnvelope(id, mustHex(t, want.Envelope))
		if outcome.code != "" || hex.EncodeToString(outcome.publicKey) != want.PublicKey {
			t.Errorf("capsule %d: envelope %s (%s), key %x", i, outcome.code, outcome.detail, outcome.publicKey)
		}
		other := fixture.Capsules[(i+1)%len(fixture.Capsules)].CapsuleID
		if outcome := verifyProducerEnvelope(other, mustHex(t, want.Envelope)); outcome.code != "envelope_payload_mismatch" {
			t.Errorf("capsule %d: its envelope over another capsule ID gives %q", i, outcome.code)
		}
	}
}
