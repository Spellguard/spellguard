// SPDX-License-Identifier: Apache-2.0

package sealed

import (
	"crypto/ecdh"
	"crypto/hpke"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"math/big"
	"regexp"
	"strings"
	"time"
)

// Per-record disclosure (SPEC.md, "Disclosure to support"): an owner
// re-wraps one record's master to Spellguard support's public key, bound to
// the record, the row and the support key by the AAD below. Support opens it
// with OpenDisclosed. The master never leaves this package.
//
// A disclosure can also cover the row's policy-checks object: a second wrap
// of that object's own master, under the same fields plus the object's kind
// and its envelope's SHA-256 (ObjectAAD), so it can't be moved to another
// object. A record-only disclosure is exactly what it was before.

const (
	disclosureInfo  = "spellguard-archive-v4 disclosure"
	disclosureLabel = "spellguard-disclosure-v1"
	// ExpiryLayout is the one way an expiry is written in the AAD: RFC 3339,
	// UTC, milliseconds.
	ExpiryLayout = "2006-01-02T15:04:05.000Z"
)

// Error codes particular to disclosures.
const (
	CodeNotDisclosable      Code = "not_disclosable"
	CodeBadSupportKey       Code = "bad_support_key"
	CodeDisclosureExpired   Code = "disclosure_expired"
	CodeDisclosureMalformed Code = "disclosure_malformed"
	CodeOwnerKeyMismatch    Code = "owner_key_mismatch"
	CodeChecksMissing       Code = "checks_missing"
)

var (
	canonicalUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	hex64         = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// Disclosure is what a disclosure wrap is bound to. Every field is part of
// the AAD, in this order.
type Disclosure struct {
	OrganizationID string `json:"organization_id"`
	LogID          string `json:"log_id"`
	DisclosureID   string `json:"disclosure_id"`
	EnvelopeSHA256 string `json:"envelope_sha256"`
	OwnerKeyID     string `json:"owner_key_id"`
	SupportKeyID   string `json:"support_key_id"`
	ExpiresAt      string `json:"expires_at"`
	// ChecksEnvelopeSHA256 is set when the disclosure also covers the row's
	// policy-checks object: the lowercase hex SHA-256 of its envelope. It is
	// not in the record wrap's AAD, only in the checks wrap's.
	ChecksEnvelopeSHA256 string `json:"checks_envelope_sha256,omitempty"`
}

// DisclosureWrap is the sealed master: base64 of HPKE's enc (32 bytes) and
// ciphertext (48 bytes).
type DisclosureWrap struct {
	Enc string `json:"enc"`
	CT  string `json:"ct"`
}

func frame(out []byte, s string) []byte {
	var n [4]byte
	binary.BigEndian.PutUint32(n[:], uint32(len(s)))
	out = append(out, n[:]...)
	return append(out, s...)
}

// AAD is the record wrap's associated data: each field framed with its
// 4-byte big-endian length, after the version label.
func (d Disclosure) AAD() []byte {
	var out []byte
	for _, s := range []string{
		disclosureLabel, d.OrganizationID, d.LogID, d.DisclosureID,
		d.EnvelopeSHA256, d.OwnerKeyID, d.SupportKeyID, d.ExpiresAt,
	} {
		out = frame(out, s)
	}
	return out
}

// ObjectAAD is a further object's wrap AAD: the record wrap's fields, then
// the object's kind and the SHA-256 of its envelope.
func (d Disclosure) ObjectAAD(kind, envelopeSHA256 string) []byte {
	return frame(frame(d.AAD(), kind), envelopeSHA256)
}

// validate checks every field's canonical form, so the same disclosure is
// always the same AAD.
func (d Disclosure) validate() error {
	switch {
	case d.OrganizationID == "" || strings.TrimSpace(d.OrganizationID) != d.OrganizationID:
		return fail(CodeDisclosureMalformed, "organization id missing")
	case !canonicalUUID.MatchString(d.LogID):
		return fail(CodeDisclosureMalformed, "log id is not a lowercase canonical UUID")
	case !canonicalUUID.MatchString(d.DisclosureID):
		return fail(CodeDisclosureMalformed, "disclosure id is not a lowercase canonical UUID")
	case !hex64.MatchString(d.EnvelopeSHA256):
		return fail(CodeDisclosureMalformed, "envelope hash is not 64 lowercase hex characters")
	case !hex64.MatchString(d.OwnerKeyID):
		return fail(CodeDisclosureMalformed, "owner key id is not 64 lowercase hex characters")
	case !hex64.MatchString(d.SupportKeyID):
		return fail(CodeDisclosureMalformed, "support key id is not 64 lowercase hex characters")
	case d.ChecksEnvelopeSHA256 != "" && !hex64.MatchString(d.ChecksEnvelopeSHA256):
		return fail(CodeDisclosureMalformed, "checks envelope hash is not 64 lowercase hex characters")
	}
	t, err := time.Parse(ExpiryLayout, d.ExpiresAt)
	if err != nil || t.UTC().Format(ExpiryLayout) != d.ExpiresAt {
		return fail(CodeDisclosureMalformed, "expiry is not RFC 3339 UTC with milliseconds")
	}
	return nil
}

// EnvelopeSHA256 is the lowercase hex SHA-256 of the exact envelope text.
func EnvelopeSHA256(envelopeText []byte) string {
	sum := sha256.Sum256(envelopeText)
	return hex.EncodeToString(sum[:])
}

// CheckSupportKey validates a support public key served for keyID: 32 bytes,
// SHA-256 equal to keyID, canonical, in the prime-order subgroup, and not a
// key whose private half is published.
func CheckSupportKey(publicKey []byte, keyID string) error {
	if len(publicKey) != keyLen || KeyID(publicKey) != keyID {
		return fail(CodeBadSupportKey, "the support key does not match its id")
	}
	if !IsPrimeOrderPublicKey(publicKey) {
		return fail(CodeBadSupportKey, "the support key is not a canonical X25519 key in the prime-order subgroup")
	}
	if IsPublishedKey(publicKey) {
		return fail(CodeBadSupportKey, "the support key is a published key")
	}
	return nil
}

// Disclose opens envelopeText exactly as Open does and seals the record's
// master to the support public key, bound to d. It fills d's envelope hash
// and owner key id (the caller's key that opened the record) and returns the
// completed disclosure, the wrap, and the opened record for the caller to
// show before it sends anything.
//
// It refuses anything but an archive sealed for opts.Organization alone.
func Disclose(envelopeText []byte, keys []*PrivateKey, opts Options, supportPublicKey []byte, d Disclosure) (*Opened, Disclosure, *DisclosureWrap, error) {
	out, err := DiscloseWithChecks(envelopeText, nil, keys, opts, supportPublicKey, d)
	if err != nil {
		return nil, d, nil, err
	}
	return out.Opened, out.Disclosure, &out.Wrap, nil
}

// ChecksObject is the row's policy-checks object, to disclose with its
// record: its exact envelope text, its record (the row's id), and the
// SHA-256 its store keeps, when there is one.
type ChecksObject struct {
	Envelope       []byte
	Record         string
	EnvelopeSHA256 string
}

// Disclosed is what DiscloseWithChecks built.
type Disclosed struct {
	Opened     *Opened
	Checks     *Opened
	Disclosure Disclosure
	Wrap       DisclosureWrap
	ChecksWrap *DisclosureWrap
}

// DiscloseWithChecks is Disclose, and, when checks is given, also wraps the
// master of the row's policy-checks object, opened with the same owner key
// and bound by ObjectAAD. The checks object must be sealed for
// opts.Organization alone.
func DiscloseWithChecks(envelopeText []byte, checks *ChecksObject, keys []*PrivateKey, opts Options, supportPublicKey []byte, d Disclosure) (*Disclosed, error) {
	if opts.Kind != KindArchive {
		return nil, fail(CodeNotDisclosable, "only an archived message can be disclosed")
	}
	if d.OrganizationID != opts.Organization {
		return nil, fail(CodeDisclosureMalformed, "the disclosure names another organization")
	}
	if err := CheckSupportKey(supportPublicKey, d.SupportKeyID); err != nil {
		return nil, err
	}
	d.ChecksEnvelopeSHA256 = ""
	var wrap *DisclosureWrap
	opened, err := open(envelopeText, keys, opts, func(header *Header, keyID string, master []byte) error {
		if len(header.Organizations) != 1 || header.Organizations[0] != opts.Organization {
			return fail(CodeNotDisclosable, "a record sealed for more than one organization can't be disclosed")
		}
		d.EnvelopeSHA256 = EnvelopeSHA256(envelopeText)
		d.OwnerKeyID = keyID
		if err := d.validate(); err != nil {
			return err
		}
		var err error
		wrap, err = sealToSupport(supportPublicKey, d.AAD(), master)
		return err
	})
	if err != nil {
		return nil, err
	}
	out := &Disclosed{Opened: opened, Disclosure: d, Wrap: *wrap}
	if checks == nil {
		return out, nil
	}
	if checks.Record == "" || strings.ToLower(checks.Record) != strings.ToLower(d.LogID) {
		return nil, fail(CodeWrongRecord, "the policy checks are for another record")
	}

	// The checks object opens with the owner key that opened the record.
	checksOpts := Options{
		Kind: KindPolicyChecks, Record: checks.Record, Organization: opts.Organization,
		Trusted: opts.Trusted, EnvelopeSHA256: checks.EnvelopeSHA256,
	}
	var ownerKeys []*PrivateKey
	for _, k := range keys {
		if k.id == d.OwnerKeyID {
			ownerKeys = append(ownerKeys, k)
		}
	}
	for _, k := range opts.KMS {
		if k.KID == d.OwnerKeyID {
			checksOpts.KMS = append(checksOpts.KMS, k)
		}
	}
	d.ChecksEnvelopeSHA256 = EnvelopeSHA256(checks.Envelope)
	var checksWrap *DisclosureWrap
	openedChecks, err := open(checks.Envelope, ownerKeys, checksOpts, func(header *Header, _ string, master []byte) error {
		if len(header.Organizations) != 1 || header.Organizations[0] != opts.Organization {
			return fail(CodeNotDisclosable, "the policy checks are not sealed for the disclosing organization alone")
		}
		if err := d.validate(); err != nil {
			return err
		}
		var err error
		checksWrap, err = sealToSupport(supportPublicKey, d.ObjectAAD(KindPolicyChecks, d.ChecksEnvelopeSHA256), master)
		return err
	})
	if err != nil {
		return nil, err
	}
	out.Checks, out.Disclosure, out.ChecksWrap = openedChecks, d, checksWrap
	return out, nil
}

func sealToSupport(supportPublicKey, aad, master []byte) (*DisclosureWrap, error) {
	pub, err := hpke.DHKEM(ecdh.X25519()).NewPublicKey(supportPublicKey)
	if err != nil {
		return nil, fail(CodeBadSupportKey, "the support key could not be used")
	}
	enc, sender, err := hpke.NewSender(pub, hpke.HKDFSHA256(), hpke.AES256GCM(), []byte(disclosureInfo))
	if err != nil {
		return nil, fail(CodeBadSupportKey, "the support key could not be used")
	}
	ct, err := sender.Seal(aad, master)
	if err != nil {
		return nil, err
	}
	return &DisclosureWrap{
		Enc: base64.StdEncoding.EncodeToString(enc),
		CT:  base64.StdEncoding.EncodeToString(ct),
	}, nil
}

// DisclosedOptions is what support expects of a disclosed record: the row's
// archive ref, the disclosure as served, the time to check expiry by, and,
// when the disclosure covers it, the row's policy-checks object.
type DisclosedOptions struct {
	Record     string
	Disclosure Disclosure
	Now        time.Time
	Checks     *DisclosedChecks
}

// DisclosedChecks is a disclosed policy-checks object: its envelope text, its
// record (the row's id), and its wrap.
type DisclosedChecks struct {
	Envelope []byte
	Record   string
	Wrap     DisclosureWrap
}

// OpenDisclosed opens a disclosed record with the support private key:
// the envelope must hash to the disclosure's envelope hash, be an archive for
// the disclosing organization alone with the owner key among its
// recipients, and the disclosure must be unexpired. The wrap opens only
// under the exact AAD, then the record opens as in Open.
//
// A disclosure that covers the row's policy-checks object needs it
// (opts.Checks), and opens it the same way under ObjectAAD; the result's
// Checks holds it. Checks for a disclosure that covers none are refused.
func OpenDisclosed(envelopeText []byte, wrap DisclosureWrap, supportKey *PrivateKey, opts DisclosedOptions) (*Opened, error) {
	d := opts.Disclosure
	if err := d.validate(); err != nil {
		return nil, err
	}
	if d.ChecksEnvelopeSHA256 == "" && opts.Checks != nil {
		return nil, fail(CodeDisclosureMalformed, "the disclosure covers no policy-checks object")
	}
	if d.ChecksEnvelopeSHA256 != "" && (opts.Checks == nil || len(opts.Checks.Envelope) == 0) {
		return nil, fail(CodeChecksMissing, "the disclosure covers the row's policy checks, which were not given")
	}
	if supportKey.ID() != d.SupportKeyID {
		return nil, fail(CodeNoMatchingKey, "the disclosure is sealed to another support key")
	}
	if EnvelopeSHA256(envelopeText) != d.EnvelopeSHA256 {
		return nil, fail(CodeEnvelopeMismatch, "the record is not the one that was disclosed")
	}
	expires, _ := time.Parse(ExpiryLayout, d.ExpiresAt)
	if !opts.Now.Before(expires) {
		return nil, fail(CodeDisclosureExpired, "the disclosure expired at %s", d.ExpiresAt)
	}
	env, err := parseEnvelope(envelopeText)
	if err != nil {
		return nil, err
	}
	header, err := parseHeader([]byte(env.Header))
	if err != nil {
		return nil, err
	}
	if header.Kind != KindArchive || env.Ciphertext == nil {
		return nil, fail(CodeNotDisclosable, "only an archived message can be disclosed")
	}
	if header.Record != opts.Record {
		return nil, fail(CodeWrongRecord, "the record was sealed for a different archive ref")
	}
	if len(header.Organizations) != 1 || header.Organizations[0] != d.OrganizationID {
		return nil, fail(CodeNotDisclosable, "the record is not sealed for the disclosing organization alone")
	}
	if !ownerListed(header, d) {
		return nil, fail(CodeOwnerKeyMismatch, "the owner key is not a recipient of the record")
	}
	opened, err := openSupportWrap(env, header, wrap, supportKey, d.AAD())
	if err != nil || opts.Checks == nil {
		return opened, err
	}

	c := opts.Checks
	if EnvelopeSHA256(c.Envelope) != d.ChecksEnvelopeSHA256 {
		return nil, fail(CodeEnvelopeMismatch, "the policy checks are not the ones that were disclosed")
	}
	cenv, err := parseEnvelope(c.Envelope)
	if err != nil {
		return nil, err
	}
	cheader, err := parseHeader([]byte(cenv.Header))
	if err != nil {
		return nil, err
	}
	if c.Record == "" || strings.ToLower(c.Record) != strings.ToLower(d.LogID) {
		return nil, fail(CodeWrongRecord, "the policy checks are for another record")
	}
	if err := checkBinding(cenv, cheader, KindPolicyChecks, c.Record); err != nil {
		return nil, err
	}
	if len(cheader.Organizations) != 1 || cheader.Organizations[0] != d.OrganizationID {
		return nil, fail(CodeNotDisclosable, "the policy checks are not sealed for the disclosing organization alone")
	}
	if !ownerListed(cheader, d) {
		return nil, fail(CodeOwnerKeyMismatch, "the owner key is not a recipient of the policy checks")
	}
	checks, err := openSupportWrap(cenv, cheader, c.Wrap, supportKey, d.ObjectAAD(KindPolicyChecks, d.ChecksEnvelopeSHA256))
	if err != nil {
		return nil, err
	}
	opened.Checks = checks
	return opened, nil
}

func ownerListed(header *Header, d Disclosure) bool {
	for _, r := range header.Recipients {
		if r.KID == d.OwnerKeyID && r.Org == d.OrganizationID {
			return true
		}
	}
	return false
}

// openSupportWrap opens a disclosure wrap under aad with the support key and
// finishes opening the object as Open does.
func openSupportWrap(env *wireEnvelope, header *Header, wrap DisclosureWrap, supportKey *PrivateKey, aad []byte) (*Opened, error) {
	if _, err := checkRecipients(env, header); err != nil {
		return nil, err
	}
	enc, err := decodeB64(wrap.Enc, keyLen)
	if err != nil {
		return nil, err
	}
	ct, err := decodeB64(wrap.CT, wrappedLen)
	if err != nil {
		return nil, err
	}
	hpkePriv, err := hpke.NewDHKEMPrivateKey(supportKey.key)
	if err != nil {
		return nil, fail(CodeUnwrapFailed, "the key could not be used")
	}
	recipient, err := hpke.NewRecipient(enc, hpkePriv, hpke.HKDFSHA256(), hpke.AES256GCM(), []byte(disclosureInfo))
	if err != nil {
		return nil, fail(CodeUnwrapFailed, "the disclosure could not be unwrapped")
	}
	master, err := recipient.Open(aad, ct)
	if err != nil || len(master) != masterLen {
		return nil, fail(CodeUnwrapFailed, "the disclosure could not be unwrapped")
	}
	defer clear(master)
	return finishOpen(env, header, master, supportKey.id)
}

// NewDisclosureID returns a fresh lowercase canonical UUID (version 4).
func NewDisclosureID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:], nil
}

// ── Key checks ──────────────────────────────────────────────────────────────

// groupOrder is the order L of curve25519's prime-order subgroup.
var groupOrder, _ = new(big.Int).SetString("7237005577332262213973186563042994240857116359379907606001950938285454250989", 10)

// IsPrimeOrderPublicKey reports whether raw is a canonical X25519 public key
// in the prime-order subgroup: [L]P is the point at infinity, computed with
// an unclamped x-only Montgomery ladder (RFC 7748's ladder without the
// clamping, which would cancel exactly the torsion this check looks for).
// Points on the twist, small-order points and points with a torsion
// component all fail. Every key a correct generator makes passes.
func IsPrimeOrderPublicKey(raw []byte) bool {
	if !IsCanonicalPublicKey(raw) {
		return false
	}
	be := make([]byte, keyLen)
	for i := range raw {
		be[keyLen-1-i] = raw[i]
	}
	u := new(big.Int).SetBytes(be)
	pMinus1 := new(big.Int).Sub(x25519P, big.NewInt(1))
	if u.Sign() == 0 || u.Cmp(big.NewInt(1)) == 0 || u.Cmp(pMinus1) == 0 {
		return false
	}
	return ladderIsInfinity(u, groupOrder)
}

func ladderIsInfinity(u, k *big.Int) bool {
	p := x25519P
	mod := func(x *big.Int) *big.Int { return x.Mod(x, p) }
	a24 := big.NewInt(121665)
	x1 := new(big.Int).Set(u)
	x2, z2 := big.NewInt(1), big.NewInt(0)
	x3, z3 := new(big.Int).Set(u), big.NewInt(1)
	swap := uint(0)
	for t := k.BitLen() - 1; t >= 0; t-- {
		kt := k.Bit(t)
		swap ^= kt
		if swap == 1 {
			x2, x3 = x3, x2
			z2, z3 = z3, z2
		}
		swap = kt
		a := mod(new(big.Int).Add(x2, z2))
		aa := mod(new(big.Int).Mul(a, a))
		b := mod(new(big.Int).Sub(x2, z2))
		bb := mod(new(big.Int).Mul(b, b))
		e := mod(new(big.Int).Sub(aa, bb))
		c := mod(new(big.Int).Add(x3, z3))
		d := mod(new(big.Int).Sub(x3, z3))
		da := mod(new(big.Int).Mul(d, a))
		cb := mod(new(big.Int).Mul(c, b))
		s := mod(new(big.Int).Add(da, cb))
		x3 = mod(new(big.Int).Mul(s, s))
		diff := mod(new(big.Int).Sub(da, cb))
		z3 = mod(new(big.Int).Mul(x1, mod(new(big.Int).Mul(diff, diff))))
		x2 = mod(new(big.Int).Mul(aa, bb))
		z2 = mod(new(big.Int).Mul(e, mod(new(big.Int).Add(aa, mod(new(big.Int).Mul(a24, e))))))
	}
	if swap == 1 {
		x2, x3 = x3, x2
		z2, z3 = z3, z2
	}
	_ = x2
	return z2.Sign() == 0
}

// publishedKeys are X25519 public keys whose private halves are public: the
// base point, the RFC 7748 and RFC 9180 test keys, and this repository's
// sealed-archive test keys. Management and the Verifier refuse the same list.
var publishedKeys = map[string]bool{
	"0900000000000000000000000000000000000000000000000000000000000000": true,
	"8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a": true,
	"de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f": true,
	"430f4b9859665145a6b1ba274024487bd66f03a2dd577d7753c68d7d7d00c00c": true,
	"6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256": true,
	"4f5698b26ae72aa5118d75a234c7af6500212af98ec57a4afaf39fa718c6fd1d": true,
	"1801571e6ef37cd82987cc7aa482a63c08c6818e7d5d8db8d32d4054cacd1d42": true,
	"7f3076bafcf3b815943043cc650d4a781432de53c5a5fb561db0049ce9352270": true,
	"8b0b096aa2b5ea3fab631bd81889ccafaf910c12fb05fa77a87bd527c821115d": true,
	"3f8ba2a0a8f28f5986f9adb7a6c25b518954ba348b2909b8b6e620535266b375": true,
}

// IsPublishedKey reports whether raw is a key whose private half is public.
func IsPublishedKey(raw []byte) bool {
	return publishedKeys[hex.EncodeToString(raw)]
}
