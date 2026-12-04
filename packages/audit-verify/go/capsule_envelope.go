// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"crypto/ed25519"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
)

// A capsule's Producer Envelope, as the capsule draft's "Producer Envelope
// wire profile" and "Class 1 verification" define it: a tagged COSE_Sign1
// whose protected header is exactly {1: -8 (EdDSA), 3:
// "application/agent-action-capsule-id", 4: the signer's raw 32-byte Ed25519
// public key}, whose unprotected header is empty, whose payload is the 32
// bytes of the capsule ID, and whose signature is Ed25519 over the COSE
// Sig_structure.

const (
	producerEnvelopeContentType = "application/agent-action-capsule-id"
	maxProducerEnvelopeBytes    = 4096
)

// envelopeOutcome is a Producer Envelope's verification result: the public
// key the envelope authenticates, or a finding code, as the draft's
// reference verifiers name it, and why.
type envelopeOutcome struct {
	publicKey ed25519.PublicKey
	code      string
	detail    string
}

func envelopeFailure(code, format string, args ...any) envelopeOutcome {
	return envelopeOutcome{code: code, detail: fmt.Sprintf(format, args...)}
}

// verifyProducerEnvelope verifies a Producer Envelope over a capsule ID (64
// lowercase hex characters) and returns the public key it authenticates.
// Whether that key may speak for anyone is the caller's decision.
//
// The draft does not make the envelope's signature strict (its
// "Conventions" say so), and the reference verifiers use their platform's
// Ed25519, so this does too. A caller trusts the key only if it is a
// published Verifier key, which is never of small order.
func verifyProducerEnvelope(capsuleID string, data []byte) envelopeOutcome {
	if !hex64.MatchString(capsuleID) {
		return envelopeFailure("capsule_id_malformed", "the capsule_id is not 64 lowercase hex characters")
	}
	if len(data) > maxProducerEnvelopeBytes {
		return envelopeFailure("envelope_too_large", "the envelope is %d bytes; at most %d are allowed", len(data), maxProducerEnvelopeBytes)
	}
	sign1, err := decodeCOSESign1(data)
	if err != nil {
		return envelopeFailure("envelope_malformed", "the envelope is malformed: %s", err)
	}
	if len(sign1.unprotected.pairs) != 0 {
		return envelopeFailure("envelope_malformed", "the envelope's unprotected header is not empty")
	}
	if alg, _ := sign1.protected.intKey(1); !alg.isInt(-8) {
		return envelopeFailure("envelope_algorithm_mismatch", "the envelope's algorithm (label 1) is not EdDSA (-8)")
	}
	if contentType, _ := sign1.protected.intKey(3); contentType.major != 3 || string(contentType.content) != producerEnvelopeContentType {
		return envelopeFailure("envelope_content_type_mismatch", "the envelope's content type (label 3) is not %s", producerEnvelopeContentType)
	}
	kid, _ := sign1.protected.intKey(4)
	publicKey, ok := kid.byteString()
	if !ok || len(publicKey) != ed25519.PublicKeySize {
		return envelopeFailure("envelope_kid_invalid", "the envelope's kid (label 4) is not a raw 32-byte Ed25519 public key")
	}
	if len(sign1.protected.pairs) != 3 {
		return envelopeFailure("envelope_protected_headers_invalid", "the envelope's protected header has entries other than alg, content type and kid")
	}
	id, _ := hex.DecodeString(capsuleID)
	if len(sign1.payload) != len(id) || subtle.ConstantTimeCompare(sign1.payload, id) != 1 {
		return envelopeFailure("envelope_payload_mismatch", "the envelope's payload is not the capsule ID")
	}
	if len(sign1.signature) != ed25519.SignatureSize {
		return envelopeFailure("envelope_signature_invalid", "the envelope's signature is not 64 bytes")
	}
	if !ed25519.Verify(ed25519.PublicKey(publicKey), coseSign1ToBeSigned(sign1.protectedBytes, sign1.payload), sign1.signature) {
		return envelopeFailure("envelope_signature_invalid", "the envelope's signature does not verify under its kid")
	}
	return envelopeOutcome{publicKey: append(ed25519.PublicKey(nil), publicKey...)}
}
