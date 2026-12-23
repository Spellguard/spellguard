// SPDX-License-Identifier: Apache-2.0

package sealed

import (
	"bytes"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
)

// AWS KMS archive keys (SPEC.md, "Sealed archives"): an RSA_4096 key used with
// RSAES_OAEP_SHA_256. Its public key is a DER SubjectPublicKeyInfo accepted
// only in its exact canonical encoding, so one key has one id. The
// TypeScript package (@spellguard/sealed-archive, validateRsaKmsPublicKey)
// gives the same codes in the same order.

// RSA key check codes.
const (
	CodeNotRSA           Code = "not_rsa"
	CodeWrongModulusSize Code = "wrong_modulus_size"
	CodeWrongExponent    Code = "wrong_exponent"
	CodeNonCanonical     Code = "non_canonical"
	CodePublishedKey     Code = "published_key"
)

const (
	rsaKMSModulusBits      = 4096
	rsaKMSExponent         = 65537
	maxDERLengthBytes      = 4
	derTagMultiByteTagMask = 0x1f
	derLongFormLengthBit   = 0x80
	derLengthBytesMask     = 0x7f
	derTagSequence         = 0x30
	derTagInteger          = 0x02
	derTagBitString        = 0x03
	derTagNull             = 0x05
	derTagObjectIdentifier = 0x06
)

// rsaEncryptionOID is 1.2.840.113549.1.1.1.
var rsaEncryptionOID = []byte{0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01}

type tlv struct{ tag, contentStart, end int }

var errDER = errors.New("malformed DER")

// readTLV reads one TLV at `at`, tolerating non-minimal lengths (the canonical
// re-encoding catches those). Single-byte tags, definite lengths only.
func readTLV(b []byte, at, limit int) (tlv, error) {
	if at+2 > limit {
		return tlv{}, errDER
	}
	tag := int(b[at])
	if tag&derTagMultiByteTagMask == derTagMultiByteTagMask {
		return tlv{}, errDER
	}
	first := int(b[at+1])
	length, contentStart := 0, 0
	if first < derLongFormLengthBit {
		length, contentStart = first, at+2
	} else {
		n := first & derLengthBytesMask
		if n == 0 || n > maxDERLengthBytes || at+2+n > limit {
			return tlv{}, errDER
		}
		for i := 0; i < n; i++ {
			length = length*256 + int(b[at+2+i])
		}
		contentStart = at + 2 + n
	}
	end := contentStart + length
	if length < 0 || end > limit {
		return tlv{}, errDER
	}
	return tlv{tag: tag, contentStart: contentStart, end: end}, nil
}

func readTagged(b []byte, at, limit, tag int) (tlv, error) {
	t, err := readTLV(b, at, limit)
	if err != nil {
		return tlv{}, err
	}
	if t.tag != tag {
		return tlv{}, errDER
	}
	return t, nil
}

func readUnsigned(b []byte, t tlv) (*big.Int, error) {
	if t.tag != derTagInteger || t.end == t.contentStart || b[t.contentStart]&0x80 != 0 {
		return nil, errDER
	}
	return new(big.Int).SetBytes(b[t.contentStart:t.end]), nil
}

// parseRSASPKI returns rsa false for a well-formed SPKI of another algorithm.
func parseRSASPKI(b []byte) (isRSA bool, n, e *big.Int, err error) {
	outer, err := readTagged(b, 0, len(b), derTagSequence)
	if err != nil || outer.end != len(b) {
		return false, nil, nil, errDER
	}
	alg, err := readTagged(b, outer.contentStart, outer.end, derTagSequence)
	if err != nil {
		return false, nil, nil, err
	}
	oid, err := readTagged(b, alg.contentStart, alg.end, derTagObjectIdentifier)
	if err != nil {
		return false, nil, nil, err
	}
	if !bytes.Equal(b[oid.contentStart:oid.end], rsaEncryptionOID) {
		return false, nil, nil, nil
	}
	if oid.end != alg.end {
		params, err := readTLV(b, oid.end, alg.end)
		if err != nil || params.tag != derTagNull || params.end != params.contentStart || params.end != alg.end {
			return false, nil, nil, errDER
		}
	}
	bits, err := readTagged(b, alg.end, outer.end, derTagBitString)
	if err != nil || bits.end != outer.end || bits.end == bits.contentStart || b[bits.contentStart] != 0 {
		return false, nil, nil, errDER
	}
	key, err := readTagged(b, bits.contentStart+1, bits.end, derTagSequence)
	if err != nil || key.end != bits.end {
		return false, nil, nil, errDER
	}
	nt, err := readTLV(b, key.contentStart, key.end)
	if err != nil {
		return false, nil, nil, err
	}
	et, err := readTLV(b, nt.end, key.end)
	if err != nil || et.end != key.end {
		return false, nil, nil, errDER
	}
	if n, err = readUnsigned(b, nt); err != nil {
		return false, nil, nil, err
	}
	if e, err = readUnsigned(b, et); err != nil {
		return false, nil, nil, err
	}
	return true, n, e, nil
}

// RSAKMSKeyID is the id of an RSA KMS key: the lowercase hex SHA-256 of its
// canonical DER SubjectPublicKeyInfo. It can't collide with an X25519 key id.
func RSAKMSKeyID(canonicalSPKI []byte) string {
	sum := sha256.Sum256(canonicalSPKI)
	return hex.EncodeToString(sum[:])
}

// ValidateRSAKMSPublicKey checks an AWS KMS key's public key as GetPublicKey
// returns it: an rsaEncryption SubjectPublicKeyInfo with a 4096-bit modulus
// and exponent 65537, in its exact canonical DER encoding (re-encoded and
// compared byte for byte). It returns the key's id and the key. Codes, in
// this order: malformed, not_rsa, wrong_modulus_size, wrong_exponent,
// non_canonical. It doesn't refuse published keys; CheckRSAKMSRecipientKey
// does.
func ValidateRSAKMSPublicKey(spki []byte) (string, *rsa.PublicKey, error) {
	isRSA, n, e, err := parseRSASPKI(spki)
	if err != nil {
		return "", nil, fail(CodeMalformed, "not a DER SubjectPublicKeyInfo")
	}
	if !isRSA {
		return "", nil, fail(CodeNotRSA, "not an rsaEncryption key")
	}
	if n.BitLen() != rsaKMSModulusBits {
		return "", nil, fail(CodeWrongModulusSize, "the modulus is %d bits, want %d", n.BitLen(), rsaKMSModulusBits)
	}
	if !e.IsInt64() || e.Int64() != rsaKMSExponent {
		return "", nil, fail(CodeWrongExponent, "the public exponent is not %d", rsaKMSExponent)
	}
	pub := &rsa.PublicKey{N: n, E: rsaKMSExponent}
	canonical, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil || !bytes.Equal(canonical, spki) {
		return "", nil, fail(CodeNonCanonical, "not the canonical DER encoding of the key")
	}
	return RSAKMSKeyID(canonical), pub, nil
}

// CheckRSAKMSRecipientKey is ValidateRSAKMSPublicKey and not a published key:
// the check for a key someone means to seal to.
func CheckRSAKMSRecipientKey(spki []byte) (string, error) {
	kid, _, err := ValidateRSAKMSPublicKey(spki)
	if err != nil {
		return "", err
	}
	if IsPublishedRSAKey(kid) {
		return "", fail(CodePublishedKey, "the key's private half is published")
	}
	return kid, nil
}

// publishedRSAKeys are the ids of RSA keys whose private halves are public:
// this repository's test key (testdata/sealed-v4/vectors.json, rsaKeys).
// @spellguard/sealed-archive holds the same list (PUBLISHED_RSA_KMS_KEY_IDS);
// tests in both languages derive each entry from its private key.
var publishedRSAKeys = map[string]bool{
	"610595a8b877dd06211ecf1251513cab03e1d8b278953dbec53fca5992672289": true,
	"6ff3b9146d33b50c3424b545e028d20f8fb6ce922d8a976ac11fd511ecf0f27b": true,
}

// IsPublishedRSAKey reports whether kid names an RSA key whose private half
// is public.
func IsPublishedRSAKey(kid string) bool { return publishedRSAKeys[strings.ToLower(kid)] }

// LocalRSAUnwrapper stands in for KMS: it decrypts with a local RSA private
// key, and, like KMS, only for the one key ARN it was given. For tests, and
// for anyone who keeps an RSA key outside KMS.
func LocalRSAUnwrapper(key *rsa.PrivateKey, keyARN string) Unwrapper {
	return UnwrapperFunc(func(arn string, wrap []byte) ([]byte, error) {
		if arn != keyARN {
			return nil, fmt.Errorf("no access to %s", arn)
		}
		out, err := rsa.DecryptOAEP(sha256.New(), nil, key, wrap, nil)
		if err != nil {
			// As KMS's InvalidCiphertextException: the wrap was not made for
			// this key.
			return nil, fmt.Errorf("the wrap was not made for %s: %w", arn, ErrWrongAnswer)
		}
		return out, nil
	})
}
