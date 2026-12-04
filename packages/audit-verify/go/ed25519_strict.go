// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"crypto/ed25519"
	"math/big"
)

// Strict Ed25519 verification, as the CLL draft requires for checkpoint
// signatures and the capsule draft's "Conventions and Definitions" defines:
// the public key A and the signature's point R must each be a canonical
// encoding and not of small order, S must be below the group order L, and
// the cofactorless equation [S]B = R + [k]A must hold.
//
// crypto/ed25519 already refuses S >= L, checks the cofactorless equation,
// and compares R by its encoding, but it accepts a non-canonical A and a
// small-order A or R. A small-order A verifies a signature anyone can make
// without a private key, so those are refused here first.

var (
	ed25519FieldPrime = new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 255), big.NewInt(19))
	// ed25519SmallOrderY are the y coordinates of the eight points whose
	// order divides 8: 1 (the identity), p − 1 (order 2), 0 (order 4), and
	// ±c (order 8). A canonical encoding with one of them is of small order
	// whatever its sign bit.
	ed25519SmallOrderY = func() []*big.Int {
		c, _ := new(big.Int).SetString("05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826", 16)
		return []*big.Int{
			big.NewInt(1), new(big.Int).Sub(ed25519FieldPrime, big.NewInt(1)), big.NewInt(0),
			c, new(big.Int).Sub(ed25519FieldPrime, c),
		}
	}()
)

// ed25519StrictPoint reports whether a 32-byte point encoding has y below
// the field prime and is not one of the small-order points. Whether it is on
// the curve at all is left to crypto/ed25519.
func ed25519StrictPoint(encoded []byte) bool {
	bigEndian := make([]byte, 32)
	for i := range bigEndian {
		bigEndian[i] = encoded[31-i]
	}
	bigEndian[0] &= 0x7f // the sign bit of x
	y := new(big.Int).SetBytes(bigEndian)
	if y.Cmp(ed25519FieldPrime) >= 0 {
		return false
	}
	for _, small := range ed25519SmallOrderY {
		if y.Cmp(small) == 0 {
			return false
		}
	}
	return true
}

// verifyEd25519Strict reports whether signature is a strictly valid Ed25519
// signature of message by the raw 32-byte publicKey.
func verifyEd25519Strict(publicKey, message, signature []byte) bool {
	if len(publicKey) != ed25519.PublicKeySize || len(signature) != ed25519.SignatureSize {
		return false
	}
	if !ed25519StrictPoint(publicKey) || !ed25519StrictPoint(signature[:32]) {
		return false
	}
	return ed25519.Verify(ed25519.PublicKey(publicKey), message, signature)
}
