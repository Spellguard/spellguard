// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
)

// Cases the conformance vectors do not cover.

func TestReadStrictJSON(t *testing.T) {
	refused := map[string]string{
		`{"a":1,"a":2}`:              "json_duplicate_member",
		`{"a":1,"\u0061":2}`:         "json_duplicate_member",
		"\ufeff{}":                   "json_malformed", // a byte order mark
		`{"a":"\ud800"}`:             "json_malformed",
		`{"a":"\udc00\ud800"}`:       "json_malformed",
		`{"a":"\ud800\u0041"}`:       "json_malformed",
		"{\"a\":\"\x01\"}":           "json_malformed",
		"{\"a\":\"\xff\"}":           "json_malformed",
		`{} {}`:                      "json_malformed",
		`{"a":01}`:                   "json_malformed",
		`{"a":1.}`:                   "json_malformed",
		`{"a":+1}`:                   "json_malformed",
		`{"a":1,}`:                   "json_malformed",
		`{"a":"\x"}`:                 "json_malformed",
		`{"a":1.0}`:                  "float_in_digest_field",
		`{"a":1e2}`:                  "float_in_digest_field",
		`{"a":-9007199254740992}`:    "unsafe_integer_in_digest_field",
		`{"a":99999999999999999999}`: "unsafe_integer_in_digest_field",
		strings.Repeat("[", 129) + strings.Repeat("]", 129): "json_too_deep",
	}
	for text, code := range refused {
		if _, err := readStrictJSON([]byte(text)); capsuleErrorCode(err) != code {
			t.Errorf("%q: %v, want %s", text, err, code)
		}
	}
	accepted := map[string]string{
		` { "b" : [ -0 , 9007199254740991, -9007199254740991, true, false, null ] , "a" : {} } `: `{"a":{},"b":[0,9007199254740991,-9007199254740991,true,false,null]}`,
		`{"\ud83d\ude00":1,"\uff3a":2,"\u00e9":3}`:                                               "{\"\u00e9\":3,\"\U0001F600\":1,\"\uff3a\":2}",
		`{"a":"\/\u0001\u001f\u007f\u2028"}`:                                                     "{\"a\":\"/\\u0001\\u001f\x7f\u2028\"}",
		strings.Repeat("[", 128) + strings.Repeat("]", 128):                                      strings.Repeat("[", 128) + strings.Repeat("]", 128),
	}
	for text, want := range accepted {
		value, err := readStrictJSON([]byte(text))
		if err != nil {
			t.Errorf("%q: %v", text, err)
			continue
		}
		if got, err := appendJCS(nil, value); err != nil || string(got) != want {
			t.Errorf("%q: JCS %s (%v), want %s", text, got, err, want)
		}
	}
}

func TestReadCapsule(t *testing.T) {
	if _, _, err := readCapsule([]byte(`[]`)); capsuleErrorCode(err) != "not_an_object" {
		t.Errorf("an array: %v", err)
	}
	if _, _, err := readCapsule([]byte(`{"canonicalization_id":"jcs"}`)); capsuleErrorCode(err) != "unsupported_format_version" {
		t.Errorf("no format_version: %v", err)
	}
	if _, _, err := readCapsule([]byte(`{"format_version":4,"canonicalization_id":"jcs"}`)); capsuleErrorCode(err) != "unsupported_format_version" {
		t.Errorf("a numeric format_version: %v", err)
	}
	_, id, err := readCapsule([]byte(`{"format_version":"4","canonicalization_id":"jcs","capsule_id":"x","signature":"s","key_id":"k","z":1}`))
	sum := sha256.Sum256([]byte(`{"canonicalization_id":"jcs","format_version":"4","z":1}`))
	if err != nil || id != hex.EncodeToString(sum[:]) {
		t.Errorf("capsule ID %s (%v)", id, err)
	}
}

// producerEnvelope builds a Producer Envelope as the draft defines it, with
// the protected header's entries in the given order.
func producerEnvelope(private ed25519.PrivateKey, id []byte, order []int64) []byte {
	protected := appendCBORHead(nil, 5, uint64(len(order)))
	for _, label := range order {
		switch label {
		case 1:
			protected = append(protected, 0x01, 0x27)
		case 3:
			protected = append(appendCBORHead(append(protected, 0x03), 3, uint64(len(producerEnvelopeContentType))), producerEnvelopeContentType...)
		case 4:
			public := private.Public().(ed25519.PublicKey)
			protected = append(appendCBORHead(append(protected, 0x04), 2, 32), public...)
		}
	}
	signature := ed25519.Sign(private, coseSign1ToBeSigned(protected, id))
	out := []byte{0xd2, 0x84}
	out = append(appendCBORHead(out, 2, uint64(len(protected))), protected...)
	out = append(out, 0xa0)
	out = append(appendCBORHead(out, 2, uint64(len(id))), id...)
	return append(appendCBORHead(out, 2, 64), signature...)
}

func TestProducerEnvelope(t *testing.T) {
	private := ed25519.NewKeyFromSeed(make([]byte, 32))
	id := sha256.Sum256([]byte("capsule"))
	capsuleID := hex.EncodeToString(id[:])
	for _, order := range [][]int64{{1, 3, 4}, {3, 4, 1}} {
		envelope := producerEnvelope(private, id[:], order)
		if got := verifyProducerEnvelope(capsuleID, envelope); got.code != "" || !got.publicKey.Equal(private.Public()) {
			t.Fatalf("order %v: %s (%s)", order, got.code, got.detail)
		}
		for i := range envelope {
			tampered := append([]byte(nil), envelope...)
			tampered[i] ^= 0x01
			if got := verifyProducerEnvelope(capsuleID, tampered); got.code == "" {
				t.Fatalf("order %v: flipping a bit of byte %d still verifies", order, i)
			}
		}
	}
	if got := verifyProducerEnvelope(strings.ToUpper(capsuleID), producerEnvelope(private, id[:], []int64{1, 3, 4})); got.code != "capsule_id_malformed" {
		t.Errorf("an uppercase capsule ID: %s", got.code)
	}
	if got := verifyProducerEnvelope(capsuleID, make([]byte, maxProducerEnvelopeBytes+1)); got.code != "envelope_too_large" {
		t.Errorf("an oversized envelope: %s", got.code)
	}
}

func TestCBORDecoder(t *testing.T) {
	refused := []string{
		"",                   // nothing
		"1817",               // 23 in two bytes
		"5f40ff",             // an indefinite byte string
		"a201000100",         // a repeated key
		"f818",               // simple value 24 in two bytes
		"fa3f800000",         // 1.0 as a float32
		"fb3ff0000000000000", // 1.0 as a float64
		"fb7ff8000000000001", // a NaN as a float64
		"62c328",             // invalid UTF-8
		"81c100",             // a tag inside
		"8201",               // a truncated array
		"9bffffffffffffffff", // an array longer than the input
		"0000",               // a byte after the item
		"1c",                 // reserved additional information
	}
	for _, h := range refused {
		data, _ := hex.DecodeString(h)
		if _, err := decodeCBOR(data); err == nil {
			t.Errorf("%s decodes", h)
		}
	}
	accepted := []string{"1818", "f97e00", "f93c00", "fa33000000", "c1a0", "a2010002a0", "f5", "3bffffffffffffffff"}
	for _, h := range accepted {
		data, _ := hex.DecodeString(h)
		if _, err := decodeCBOR(data); err != nil {
			t.Errorf("%s: %v", h, err)
		}
	}
	deterministic, _ := decodeCBOR([]byte{0xa2, 0x01, 0x00, 0x61, 0x61, 0x00})
	unsorted, _ := decodeCBOR([]byte{0xa2, 0x61, 0x61, 0x00, 0x01, 0x00})
	if !cborDeterministic(deterministic) || cborDeterministic(unsorted) {
		t.Error("cborDeterministic does not follow the bytewise order of the keys")
	}
}

func TestCLLCheckpointTampering(t *testing.T) {
	var fixture crossLanguage
	readJSONFile(t, "../testdata/cross-language/action-state-ts.json", &fixture)
	for _, c := range fixture.Checkpoints {
		data := mustHex(t, c.COSE)
		for i := range data {
			tampered := append([]byte(nil), data...)
			tampered[i] ^= 0x01
			if _, err := verifyCLLCheckpoint(tampered); err == nil {
				t.Fatalf("checkpoint through %d leaves: flipping a bit of byte %d still verifies", c.Leaves, i)
			}
		}
	}
}

func TestCLLTimestamps(t *testing.T) {
	valid := []string{"2026-01-01T00:00:00Z", "2026-01-01T00:00:00.000Z", "2024-02-29T23:59:59.123456789123+23:59", "0000-02-29T00:00:00-00:00"}
	invalid := []string{"2026-02-29T00:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T00:00:60Z", "2026-01-01T00:00:00+24:00",
		"2026-01-01T00:00:00+23:60", "2026-01-01t00:00:00Z", "2026-01-01T00:00:00", "2026-01-01T00:00:00,5Z", "2026-13-01T00:00:00Z", "2026-01-00T00:00:00Z"}
	for _, s := range valid {
		if !isCLLTimestamp(s) {
			t.Errorf("%s is refused", s)
		}
	}
	for _, s := range invalid {
		if isCLLTimestamp(s) {
			t.Errorf("%s is accepted", s)
		}
	}
}
