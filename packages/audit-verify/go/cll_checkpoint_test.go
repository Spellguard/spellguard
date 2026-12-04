// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"maps"
	"slices"
	"testing"
)

func cborTextOf(s string) []byte { return append(appendCBORHead(nil, 3, uint64(len(s))), s...) }

func cborBytesOf(b []byte) []byte { return append(appendCBORHead(nil, 2, uint64(len(b))), b...) }

// cborTextMap encodes a map with text keys in deterministic order.
func cborTextMap(entries map[string][]byte) []byte {
	keys := slices.Collect(maps.Keys(entries))
	slices.SortFunc(keys, func(a, b string) int { return bytes.Compare(cborTextOf(a), cborTextOf(b)) })
	out := appendCBORHead(nil, 5, uint64(len(keys)))
	for _, k := range keys {
		out = append(append(out, cborTextOf(k)...), entries[k]...)
	}
	return out
}

// signCLLCheckpoint signs claims as a CLL checkpoint of logID.
func signCLLCheckpoint(private ed25519.PrivateKey, logID string, claims []byte) []byte {
	protected := []byte{0xa4, 0x01, 0x27, 0x03}
	protected = append(protected, cborTextOf(cllCheckpointContentType)...)
	protected = append(append(protected, 0x04), cborBytesOf(private.Public().(ed25519.PublicKey))...)
	protected = append(append(protected, 0x0f, 0xa2, 0x01), cborTextOf(logID)...)
	protected = append(append(protected, 0x02), cborTextOf(logID)...)
	signature := ed25519.Sign(private, coseSign1ToBeSigned(protected, claims))
	out := append([]byte{0xd2, 0x84}, cborBytesOf(protected)...)
	out = append(append(out, 0xa0), cborBytesOf(claims)...)
	return append(out, cborBytesOf(signature)...)
}

func TestCLLCheckpointClaims(t *testing.T) {
	private := ed25519.NewKeyFromSeed(bytes.Repeat([]byte{7}, 32))
	var m cllMMR
	m.append(sha256.Sum256([]byte("leaf 1")))
	peak := m.peakHashes()[0]
	claims := func(drop string, extra map[string][]byte) []byte {
		entries := map[string][]byte{
			"kind":            cborTextOf("cll-checkpoint"),
			"log_size":        appendCBORHead(nil, 0, 1),
			"prev_size":       appendCBORHead(nil, 0, 0),
			"commitment":      cborBytesOf(append([]byte{0x81, 0x58, 0x20}, peak...)),
			"prev_commitment": cborBytesOf(nil),
			"issued_at":       cborTextOf("2026-11-30T12:00:00Z"),
		}
		delete(entries, drop)
		maps.Copy(entries, extra)
		return cborTextMap(entries)
	}
	got, err := verifyCLLCheckpoint(signCLLCheckpoint(private, "log", claims("", nil)))
	if err != nil {
		t.Fatalf("a valid first checkpoint: %v", err)
	}
	if root := m.root(); got.size != 1 || got.root != hex.EncodeToString(root[:]) || got.previousSize != 0 || got.previousRoot != "" || got.logID != "log" {
		t.Fatalf("it states %+v", got)
	}
	cadence := map[string][]byte{"cadence": appendCBORHead(nil, 0, 60)}
	if _, err := verifyCLLCheckpoint(signCLLCheckpoint(private, "log", claims("", cadence))); err != nil {
		t.Fatalf("with a cadence: %v", err)
	}
	// Six members, but no prev_size: CLL refuses it, and so must this.
	for _, drop := range []string{"prev_size", "log_size", "issued_at", "kind", "commitment", "prev_commitment"} {
		if _, err := verifyCLLCheckpoint(signCLLCheckpoint(private, "log", claims(drop, cadence))); err == nil {
			t.Errorf("a checkpoint without %s verifies", drop)
		}
	}
	if _, err := verifyCLLCheckpoint(signCLLCheckpoint(private, "log", claims("", map[string][]byte{"other": appendCBORHead(nil, 0, 1)}))); err == nil {
		t.Error("a checkpoint with an unknown claim verifies")
	}
	if _, err := verifyCLLCheckpoint(signCLLCheckpoint(private, "a log", claims("", nil))); err == nil {
		t.Error("a checkpoint whose log id has a space verifies")
	}
}
