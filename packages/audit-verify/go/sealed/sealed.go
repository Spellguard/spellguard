// SPDX-License-Identifier: Apache-2.0

// Package sealed opens Spellguard sealed archives (format v4): archived
// messages, and the other content an organization seals (policy checks, A2A
// tasks and messages), sealed to keys only the organization holds: X25519
// key files and RSA keys in the organization's own AWS KMS. Spellguard stores
// them and cannot read them. SPEC.md, "Sealed archives", is the format; this
// is the reference opener. It uses only the Go standard library
// (crypto/hpke, RFC 9180; crypto/rsa for the test unwrapper); a KMS key is
// reached through an Unwrapper the caller supplies.
//
// Opening is strict. A v2 or v3 archive, an unknown suite or recipient type,
// an object sealed for another kind, record or organization, a recipient the
// caller doesn't trust, or any authentication failure is an error. Nothing
// falls back.
package sealed

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/hpke"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"math/bits"
	"regexp"
	"strconv"
	"strings"
)

// Format constants (SPEC.md, "Sealed archives").
const (
	Version    = 4
	Format     = "spellguard-archive-v4"
	Commitment = "hmac-sha256"
	Padding    = "padme-256"

	// MaxRecipients bounds the keys one record is sealed to.
	MaxRecipients = 16

	// The kinds of sealed object, and what each one's record names: an
	// archived message (the archive ref), a commitment key for a record with
	// no archived message (the commitment's message id), an audit row's full
	// policy checks (the row's id), an A2A task's content (the task id), and
	// one A2A task thread record: a message, a progress note or the terminal
	// notice (the thread record's id).
	KindArchive       = "archive"
	KindCommitmentKey = "commitment-key"
	KindPolicyChecks  = "policy-checks"
	KindA2ATask       = "a2a-task"
	KindA2AMessage    = "a2a-message"

	// The recipient types: an X25519 key file, and an RSA key in AWS KMS.
	TypeX25519    = "x25519"
	TypeAWSKMSRSA = "aws-kms-rsa"

	hpkeInfo   = "spellguard-archive-v4 wrap"
	hkdfSalt   = "spellguard-archive-v4"
	masterLen  = 32
	nonceLen   = 12
	keyLen     = 32
	wrappedLen = masterLen + 16
	// KMSWrapLen is an aws-kms-rsa wrap: RSAES-OAEP-SHA-256 under a 4096-bit
	// key.
	KMSWrapLen = 512
	// kmsPlaintextLen is what a KMS unwrap returns: master and the header's
	// SHA-256.
	kmsPlaintextLen = masterLen + sha256.Size
	suiteKEM        = 0x0020
	suiteKDF        = 0x0001
	suiteAEAD       = 0x0002
	gcmTagBytes     = 16
	minPadded       = 256
)

var keyIDPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// HasPayload reports whether a kind carries an encrypted payload: every kind
// but commitment-key.
func HasPayload(kind string) bool { return kind != KindCommitmentKey }

// HasRecordCommitment reports whether a kind has a keyed record commitment
// (the row's message_hash): archive and commitment-key only. The other kinds
// are bound by their header and the object's SHA-256, which their store
// keeps (Options.EnvelopeSHA256).
func HasRecordCommitment(kind string) bool {
	return kind == KindArchive || kind == KindCommitmentKey
}

func knownKind(kind string) bool {
	switch kind {
	case KindArchive, KindCommitmentKey, KindPolicyChecks, KindA2ATask, KindA2AMessage:
		return true
	}
	return false
}

// Code names why an envelope was refused.
type Code string

// The refusal codes.
const (
	CodeInvalidInput       Code = "invalid_input"
	CodeEnvelopeMismatch   Code = "envelope_mismatch"
	CodeNotSealed          Code = "not_sealed"
	CodeMalformed          Code = "malformed"
	CodeUnsupported        Code = "unsupported"
	CodeWrongKind          Code = "wrong_kind"
	CodeWrongRecord        Code = "wrong_record"
	CodeWrongOrganization  Code = "wrong_organization"
	CodeRecipientMismatch  Code = "recipient_mismatch"
	CodeUntrustedRecipient Code = "untrusted_recipient"
	CodeNoMatchingKey      Code = "no_matching_key"
	CodeUnwrapFailed       Code = "unwrap_failed"
	CodeWrapHeaderMismatch Code = "wrap_header_mismatch"
	CodeKeyCommitment      Code = "key_commitment_mismatch"
	CodeDecryptFailed      Code = "decrypt_failed"
	CodeBadPadding         Code = "bad_padding"
)

// Error is a refusal to open an envelope.
type Error struct {
	Code    Code
	Message string
	// Untrusted lists the recipients the caller doesn't trust, for
	// CodeUntrustedRecipient.
	Untrusted []Recipient
	// Err is the underlying error, such as a KMS refusal from an Unwrapper.
	Err error
}

func (e *Error) Error() string {
	if e.Err != nil {
		return fmt.Sprintf("%s: %s: %v", e.Code, e.Message, e.Err)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// Unwrap returns the underlying error.
func (e *Error) Unwrap() error { return e.Err }

func fail(code Code, format string, args ...any) error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// KeyID is a key's id: the lowercase hex SHA-256 of its raw 32-byte X25519
// public key.
func KeyID(publicKey []byte) string {
	sum := sha256.Sum256(publicKey)
	return hex.EncodeToString(sum[:])
}

// PrivateKey is an organization's archive key.
type PrivateKey struct {
	key *ecdh.PrivateKey
	id  string
}

// ID is the key's id.
func (k *PrivateKey) ID() string { return k.id }

// PublicKey is the raw 32-byte public key.
func (k *PrivateKey) PublicKey() []byte { return k.key.PublicKey().Bytes() }

// NewPrivateKey wraps a raw 32-byte X25519 private key.
func NewPrivateKey(raw []byte) (*PrivateKey, error) {
	key, err := ecdh.X25519().NewPrivateKey(raw)
	if err != nil {
		return nil, fmt.Errorf("not an X25519 private key: %w", err)
	}
	return &PrivateKey{key: key, id: KeyID(key.PublicKey().Bytes())}, nil
}

// GenerateKey creates a new archive key.
func GenerateKey() (*PrivateKey, error) {
	key, err := ecdh.X25519().GenerateKey(nil)
	if err != nil {
		return nil, err
	}
	return &PrivateKey{key: key, id: KeyID(key.PublicKey().Bytes())}, nil
}

// MarshalPEM encodes the key as a PKCS #8 "PRIVATE KEY" PEM block, the form
// `openssl genpkey -algorithm X25519` writes.
func (k *PrivateKey) MarshalPEM() ([]byte, error) {
	der, err := x509.MarshalPKCS8PrivateKey(k.key)
	if err != nil {
		return nil, err
	}
	return pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}), nil
}

// ParsePrivateKey reads a key file: a PKCS #8 PEM X25519 key, or 64 hex
// characters.
func ParsePrivateKey(data []byte) (*PrivateKey, error) {
	trimmed := bytes.TrimSpace(data)
	if block, _ := pem.Decode(trimmed); block != nil {
		return parsePEMPrivateKey(block)
	}
	raw, err := hex.DecodeString(string(trimmed))
	if err != nil || len(raw) != keyLen {
		return nil, errors.New("want a PKCS #8 PEM X25519 key or 64 hex characters")
	}
	return NewPrivateKey(raw)
}

// ParsePrivateKeyPEM reads a PKCS #8 PEM X25519 key and nothing else. Use it
// wherever a key is registered: 64 hex characters can't be told apart from a
// public key, and a public key used as a private key makes a key whose
// private half anyone can compute.
func ParsePrivateKeyPEM(data []byte) (*PrivateKey, error) {
	block, _ := pem.Decode(bytes.TrimSpace(data))
	if block == nil {
		return nil, errors.New("want a PKCS #8 PEM X25519 private key (from `spellguard audit seal keygen`)")
	}
	return parsePEMPrivateKey(block)
}

func parsePEMPrivateKey(block *pem.Block) (*PrivateKey, error) {
	if block.Type != "PRIVATE KEY" {
		return nil, fmt.Errorf("PEM block is %q, want PRIVATE KEY", block.Type)
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("not a PKCS #8 key: %w", err)
	}
	key, ok := parsed.(*ecdh.PrivateKey)
	if !ok || key.Curve() != ecdh.X25519() {
		return nil, errors.New("not an X25519 key")
	}
	return &PrivateKey{key: key, id: KeyID(key.PublicKey().Bytes())}, nil
}

// x25519P is 2^255 - 19.
var x25519P = new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 255), big.NewInt(19))

// IsCanonicalPublicKey reports whether raw is a canonical X25519 encoding: 32
// bytes, the top bit clear, and u below 2^255 - 19. A non-canonical encoding
// names the same point as a canonical one under another key id.
func IsCanonicalPublicKey(raw []byte) bool {
	if len(raw) != keyLen || raw[31]&0x80 != 0 {
		return false
	}
	be := make([]byte, keyLen)
	for i := range raw {
		be[keyLen-1-i] = raw[i]
	}
	return new(big.Int).SetBytes(be).Cmp(x25519P) < 0
}

// ParsePublicKey reads a raw 32-byte X25519 public key from 64 hex characters,
// refusing a non-canonical encoding and a low-order point.
func ParsePublicKey(text string) ([]byte, error) {
	raw, err := hex.DecodeString(strings.TrimSpace(text))
	if err != nil || len(raw) != keyLen {
		return nil, errors.New("want 64 hex characters")
	}
	if !IsCanonicalPublicKey(raw) {
		return nil, errors.New("not a canonical X25519 public key")
	}
	pub, err := ecdh.X25519().NewPublicKey(raw)
	if err != nil {
		return nil, err
	}
	probe, err := ecdh.X25519().GenerateKey(nil)
	if err != nil {
		return nil, err
	}
	if _, err := probe.ECDH(pub); err != nil {
		return nil, errors.New("low-order X25519 point")
	}
	return raw, nil
}

// Recipient is one key a record is sealed to, as its header lists it.
type Recipient struct {
	KID  string `json:"kid"`
	Org  string `json:"org"`
	Type string `json:"type"`
	// KeyARN is the full KMS key ARN of an aws-kms-rsa recipient.
	KeyARN string `json:"keyArn,omitempty"`
}

// TrustedKey is a key the caller accepts as a recipient. A KMS key is trusted
// only together with the ARN it was registered with.
type TrustedKey struct {
	KID    string `json:"kid"`
	Type   string `json:"type"`
	KeyARN string `json:"keyArn,omitempty"`
}

// TrustX25519 is the trust entry for an X25519 key id.
func TrustX25519(kid string) TrustedKey { return TrustedKey{KID: kid, Type: TypeX25519} }

// matches reports whether t is the trust entry for r: same id, same type,
// and for a KMS key the same ARN.
func (t TrustedKey) matches(r Recipient) bool {
	return t.KID == r.KID && t.Type == r.Type && (r.Type != TypeAWSKMSRSA || t.KeyARN == r.KeyARN)
}

// Unwrapper decrypts an aws-kms-rsa wrap: the key ARN to decrypt with and the
// 512-byte wrap in, the 64-byte plaintext out. The CLI calls kms:Decrypt
// (RSAES_OAEP_SHA_256) and checks the response's KeyId is the ARN; the audit
// checker runs a program (CommandUnwrapper); tests use LocalRSAUnwrapper.
type Unwrapper interface {
	Unwrap(keyARN string, wrap []byte) ([]byte, error)
}

// ErrWrongAnswer marks an Unwrapper error that is about the wrap or the
// answer, not about whether the key could be used: the holder refused the
// wrap as not made for its key, answered for another key, or answered with
// the wrong length. The opener stops there, as it does for a wrong-length
// answer or a header-hash mismatch, instead of trying the next key, so a
// tampered or misdirected answer is never hidden by another key opening the
// record. Wrap it (fmt.Errorf("...: %w", ErrWrongAnswer)), or return an
// error whose Is reports it. Any other Unwrapper error means the key
// couldn't be used, and the next key is tried.
var ErrWrongAnswer = errors.New("the key holder refused the wrap or answered wrongly")

// UnwrapperFunc adapts a function to Unwrapper.
type UnwrapperFunc func(keyARN string, wrap []byte) ([]byte, error)

// Unwrap calls f.
func (f UnwrapperFunc) Unwrap(keyARN string, wrap []byte) ([]byte, error) { return f(keyARN, wrap) }

// KMSKey is an aws-kms-rsa key the caller can unwrap with.
type KMSKey struct {
	KID string
	// KeyARN is the ARN the key was registered with. It must equal the
	// trusted entry's, and it is the ARN the Unwrapper is called with.
	KeyARN    string
	Unwrapper Unwrapper
}

// KeySet is the key-set version of one sealed organization.
type KeySet struct {
	Org     string `json:"org"`
	Version int64  `json:"version"`
}

// Suite holds the RFC 9180 identifiers.
type Suite struct {
	KEM  int `json:"kem"`
	KDF  int `json:"kdf"`
	AEAD int `json:"aead"`
}

// Header is the parsed header. Its exact text is what was authenticated.
type Header struct {
	Format        string      `json:"format"`
	Kind          string      `json:"kind"`
	Suite         Suite       `json:"suite"`
	Record        string      `json:"record"`
	Organizations []string    `json:"organizations"`
	Recipients    []Recipient `json:"recipients"`
	KeySets       []KeySet    `json:"keySets"`
	Nonce         *string     `json:"nonce,omitempty"`
	Padding       *string     `json:"padding,omitempty"`
	KeyCommitment string      `json:"keyCommitment"`
	Commitment    string      `json:"commitment"`
	SealedAt      string      `json:"sealedAt"`
}

type wireWrap struct {
	KID string  `json:"kid"`
	Enc *string `json:"enc,omitempty"`
	CT  string  `json:"ct"`
}

type wireEnvelope struct {
	Version    int        `json:"version"`
	Header     string     `json:"header"`
	Recipients []wireWrap `json:"recipients"`
	Ciphertext *string    `json:"ciphertext,omitempty"`
	// ciphertext is Ciphertext decoded, when there is one: parseEnvelope
	// decodes it, so a malformed payload is refused before any key is used.
	ciphertext []byte
}

// Options say what the caller expects and whom it trusts.
type Options struct {
	Kind         string
	Record       string
	Organization string
	// Trusted holds every key the caller accepts as a recipient: the keys it
	// generated or pinned plus any it names explicitly. A record sealed to
	// any other key is refused before anything is unwrapped.
	Trusted []TrustedKey
	// KMS holds the aws-kms-rsa keys the caller can unwrap with. They are
	// tried after the X25519 keys passed to Open, in order.
	KMS []KMSKey
	// EnvelopeSHA256, when set, is the lowercase hex SHA-256 of the exact
	// envelope text the caller expects, compared before anything else. Set
	// it for policy-checks, a2a-task and a2a-message objects, which have no
	// keyed commitment: their store keeps each object's hash.
	EnvelopeSHA256 string
}

// Opened is an opened record.
type Opened struct {
	Header    Header
	Plaintext []byte
	// KeyID is the caller's key that opened it.
	KeyID string
	// Checks is the row's policy-checks object, when OpenDisclosed opened a
	// disclosure that covers it.
	Checks *Opened
	rck    []byte
}

// CommitmentMatches reports whether HMAC-SHA256(record-commitment key,
// committed) equals messageHash (hex). It is false for the kinds that have no
// record commitment.
func (o *Opened) CommitmentMatches(committed []byte, messageHash string) bool {
	if o.rck == nil {
		return false
	}
	mac := hmac.New(sha256.New, o.rck)
	mac.Write(committed)
	want, err := hex.DecodeString(strings.ToLower(messageHash))
	if err != nil {
		return false
	}
	return hmac.Equal(mac.Sum(nil), want)
}

// IsSealedEnvelope reports whether text is a v4 envelope's outer shape: a
// JSON object whose member named exactly "version" is the number 4, read as
// JSON.parse reads it (so 4.0 counts, and a later duplicate wins). Whether 4
// is written plainly is the strict parse's question: an envelope that says
// 4 any other way is malformed, not something else. "Version" is no
// version member at all, so that text is not a sealed record.
func IsSealedEnvelope(text []byte) bool {
	var probe map[string]json.RawMessage
	if json.Unmarshal(text, &probe) != nil {
		return false
	}
	raw, ok := probe["version"]
	if !ok {
		return false
	}
	// Into any, so a string ("4") stays a string: json.Number alone would
	// take a quoted number too.
	var v any
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	if dec.Decode(&v) != nil {
		return false
	}
	n, ok := v.(json.Number)
	if !ok {
		return false
	}
	f, err := strconv.ParseFloat(string(n), 64)
	return err == nil && f == Version
}

// Open opens a v4 envelope with one of keys, or one of opts.KMS.
func Open(envelopeText []byte, keys []*PrivateKey, opts Options) (*Opened, error) {
	return open(envelopeText, keys, opts, nil)
}

// open is Open, with onMaster called on the unwrapped master after the key
// commitment and the payload have been checked, before master is cleared.
// The master never leaves this package.
func open(envelopeText []byte, keys []*PrivateKey, opts Options, onMaster func(header *Header, keyID string, master []byte) error) (*Opened, error) {
	if opts.EnvelopeSHA256 != "" {
		if !keyIDPattern.MatchString(opts.EnvelopeSHA256) {
			return nil, fail(CodeInvalidInput, "the expected envelope hash is not 64 lowercase hex characters")
		}
		if subtle.ConstantTimeCompare([]byte(EnvelopeSHA256(envelopeText)), []byte(opts.EnvelopeSHA256)) != 1 {
			return nil, fail(CodeEnvelopeMismatch, "the object is not the one expected: its SHA-256 differs")
		}
	}
	env, err := parseEnvelope(envelopeText)
	if err != nil {
		return nil, err
	}
	header, err := parseHeader([]byte(env.Header))
	if err != nil {
		return nil, err
	}
	if err := checkBinding(env, header, opts.Kind, opts.Record); err != nil {
		return nil, err
	}
	if !contains(header.Organizations, opts.Organization) {
		return nil, fail(CodeWrongOrganization, "the record was not sealed for this organization")
	}
	wraps, err := checkRecipients(env, header)
	if err != nil {
		return nil, err
	}
	trustedFor := map[string]TrustedKey{}
	var untrusted []Recipient
	for _, r := range header.Recipients {
		found := false
		for _, t := range opts.Trusted {
			if t.matches(r) {
				trustedFor[r.KID], found = t, true
				break
			}
		}
		if !found {
			untrusted = append(untrusted, r)
		}
	}
	if len(untrusted) > 0 {
		ids := make([]string, len(untrusted))
		for i, r := range untrusted {
			ids[i] = r.KID
		}
		return nil, &Error{
			Code:      CodeUntrustedRecipient,
			Message:   "sealed to keys this caller doesn't trust: " + strings.Join(ids, ", "),
			Untrusted: untrusted,
		}
	}

	aad := []byte(env.Header)
	typeOf := map[string]string{}
	for _, r := range header.Recipients {
		typeOf[r.KID] = r.Type
	}
	var master []byte
	var keyID string
	for _, k := range keys {
		if typeOf[k.id] == TypeX25519 {
			if master, err = unwrapX25519(k, wraps[k.id], aad); err != nil {
				return nil, err
			}
			keyID = k.id
			break
		}
	}
	// KMS keys in order. When the key holder can't unwrap (the key is
	// disabled, the reader role is refused, a counterparty's key this caller
	// can't reach), the next recipient key is tried, and that first failure
	// is the answer only if none opens. An answer that is the wrong length or
	// made for another header, and a key commitment that doesn't match, say
	// the object itself is wrong: those are final.
	var holderErr error
	if master == nil {
		for _, k := range opts.KMS {
			if typeOf[k.KID] != TypeAWSKMSRSA || k.Unwrapper == nil || k.KeyARN != trustedFor[k.KID].KeyARN {
				continue
			}
			// Always the registered ARN (the trusted entry's), never one read
			// from the record alone.
			m, holderFailed, err := unwrapKMS(k.Unwrapper, trustedFor[k.KID].KeyARN, wraps[k.KID], aad)
			if holderFailed {
				if holderErr == nil {
					holderErr = err
				}
				continue
			}
			if err != nil {
				return nil, err
			}
			master, keyID = m, k.KID
			break
		}
	}
	if master == nil {
		if holderErr != nil {
			return nil, holderErr
		}
		return nil, fail(CodeNoMatchingKey, "the record is not sealed to any of the supplied keys")
	}
	defer clear(master)
	opened, err := finishOpen(env, header, master, keyID)
	if err != nil {
		return nil, err
	}
	if onMaster != nil {
		if err := onMaster(header, keyID, master); err != nil {
			return nil, err
		}
	}
	return opened, nil
}

// checkBinding checks the kind, the payload's presence and the record.
func checkBinding(env *wireEnvelope, header *Header, kind, record string) error {
	if header.Kind != kind {
		return fail(CodeWrongKind, "expected a %s object, got %s", kind, header.Kind)
	}
	if HasPayload(header.Kind) && env.Ciphertext == nil {
		return fail(CodeMalformed, "a %s object has no ciphertext", header.Kind)
	}
	if !HasPayload(header.Kind) && env.Ciphertext != nil {
		return fail(CodeMalformed, "a commitment-key object carries a ciphertext")
	}
	if header.Record != record {
		return fail(CodeWrongRecord, "the object was sealed for a different record")
	}
	return nil
}

// checkRecipients checks the wraps match the header's recipients one for
// one, each in its type's shape, and returns them by key id.
func checkRecipients(env *wireEnvelope, header *Header) (map[string]wireWrap, error) {
	headerKIDs := map[string]bool{}
	for _, r := range header.Recipients {
		if headerKIDs[r.KID] {
			return nil, fail(CodeRecipientMismatch, "duplicate recipient %s", r.KID)
		}
		headerKIDs[r.KID] = true
	}
	wraps := map[string]wireWrap{}
	for _, w := range env.Recipients {
		if _, dup := wraps[w.KID]; dup || !headerKIDs[w.KID] {
			return nil, fail(CodeRecipientMismatch, "the recipients listed in the header and the wraps differ")
		}
		wraps[w.KID] = w
	}
	if len(wraps) != len(headerKIDs) {
		return nil, fail(CodeRecipientMismatch, "the recipients listed in the header and the wraps differ")
	}
	for _, r := range header.Recipients {
		if (r.Type == TypeX25519) != (wraps[r.KID].Enc != nil) {
			return nil, fail(CodeMalformed, "the wrap for %s is not in the shape of an %s recipient", r.KID, r.Type)
		}
	}
	return wraps, nil
}

func unwrapX25519(key *PrivateKey, wrap wireWrap, aad []byte) ([]byte, error) {
	enc, err := decodeB64(*wrap.Enc, keyLen)
	if err != nil {
		return nil, err
	}
	ct, err := decodeB64(wrap.CT, wrappedLen)
	if err != nil {
		return nil, err
	}
	hpkePriv, err := hpke.NewDHKEMPrivateKey(key.key)
	if err != nil {
		return nil, fail(CodeUnwrapFailed, "the key could not be used")
	}
	recipient, err := hpke.NewRecipient(enc, hpkePriv, hpke.HKDFSHA256(), hpke.AES256GCM(), []byte(hpkeInfo))
	if err != nil {
		return nil, fail(CodeUnwrapFailed, "the record key could not be unwrapped")
	}
	master, err := recipient.Open(aad, ct)
	if err != nil || len(master) != masterLen {
		return nil, fail(CodeUnwrapFailed, "the record key could not be unwrapped")
	}
	return master, nil
}

// unwrapKMS unwraps through the caller's Unwrapper. The 64 bytes must be
// master followed by the SHA-256 of the header bytes. holderFailed is true
// when the Unwrapper itself returned an error (the key couldn't be used),
// as opposed to an answer that is wrong for this object (or an Unwrapper
// error marked ErrWrongAnswer).
func unwrapKMS(u Unwrapper, keyARN string, wrap wireWrap, aad []byte) (master []byte, holderFailed bool, err error) {
	ct, err := decodeB64(wrap.CT, KMSWrapLen)
	if err != nil {
		return nil, false, err
	}
	out, err := u.Unwrap(keyARN, ct)
	if err != nil {
		// A wrong answer is final; a key that couldn't be used isn't.
		return nil, !errors.Is(err, ErrWrongAnswer), &Error{Code: CodeUnwrapFailed, Message: "the record key could not be unwrapped through KMS", Err: err}
	}
	defer clear(out)
	if len(out) != kmsPlaintextLen {
		return nil, false, fail(CodeUnwrapFailed, "the KMS unwrap did not return %d bytes", kmsPlaintextLen)
	}
	sum := sha256.Sum256(aad)
	if subtle.ConstantTimeCompare(out[masterLen:], sum[:]) != 1 {
		return nil, false, fail(CodeWrapHeaderMismatch, "the KMS wrap was made for another header")
	}
	return bytes.Clone(out[:masterLen]), false, nil
}

// finishOpen derives the record's keys from master, checks the key
// commitment, and decrypts an archive's payload. The caller clears master.
func finishOpen(env *wireEnvelope, header *Header, master []byte, keyID string) (*Opened, error) {
	aad := []byte(env.Header)
	aeadKey, keyCommitment, rck, err := deriveKeys(master)
	if err != nil {
		return nil, err
	}
	defer clear(aeadKey)
	defer clear(keyCommitment)
	if subtle.ConstantTimeCompare([]byte(hex.EncodeToString(keyCommitment)), []byte(header.KeyCommitment)) != 1 {
		clear(rck)
		return nil, fail(CodeKeyCommitment, "the record key does not match the header")
	}

	opened := &Opened{Header: *header, KeyID: keyID}
	if HasRecordCommitment(header.Kind) {
		opened.rck = rck
	} else {
		clear(rck)
	}
	if HasPayload(header.Kind) {
		nonce, err := decodeB64(*header.Nonce, nonceLen)
		if err != nil {
			return nil, err
		}
		ciphertext := env.ciphertext
		padded, err := openGCM(aeadKey, nonce, ciphertext, aad)
		if err != nil {
			clear(opened.rck)
			return nil, fail(CodeDecryptFailed, "the record failed authentication")
		}
		plaintext, ok := unpad(padded)
		if !ok {
			clear(opened.rck)
			return nil, fail(CodeBadPadding, "the record padding is invalid")
		}
		opened.Plaintext = plaintext
	}
	return opened, nil
}

func deriveKeys(master []byte) (aeadKey, keyCommitment, recordCommitment []byte, err error) {
	prk, err := hkdf.Extract(sha256.New, master, []byte(hkdfSalt))
	if err != nil {
		return nil, nil, nil, err
	}
	defer clear(prk)
	if aeadKey, err = hkdf.Expand(sha256.New, prk, "aead-key", 32); err != nil {
		return nil, nil, nil, err
	}
	if keyCommitment, err = hkdf.Expand(sha256.New, prk, "key-commitment", 32); err != nil {
		return nil, nil, nil, err
	}
	if recordCommitment, err = hkdf.Expand(sha256.New, prk, "record-commitment", 32); err != nil {
		return nil, nil, nil, err
	}
	return aeadKey, keyCommitment, recordCommitment, nil
}

// The exact field names of each object, for strictJSON.
var (
	envelopeFields  = fieldSet{required: []string{"version", "header", "recipients"}, optional: []string{"ciphertext"}}
	wrapFields      = fieldSet{required: []string{"kid", "ct"}, optional: []string{"enc"}}
	headerFields    = fieldSet{required: []string{"format", "kind", "suite", "record", "organizations", "recipients", "keySets", "keyCommitment", "commitment", "sealedAt"}, optional: []string{"nonce", "padding"}}
	suiteFields     = fieldSet{required: []string{"kem", "kdf", "aead"}}
	recipientFields = fieldSet{required: []string{"kid", "org", "type"}, optional: []string{"keyArn"}}
	keySetFields    = fieldSet{required: []string{"org", "version"}}
)

func parseEnvelope(text []byte) (*wireEnvelope, error) {
	if !IsSealedEnvelope(text) {
		return nil, fail(CodeNotSealed, "not a v4 sealed record")
	}
	if err := strictJSON(text, envelopeFields, map[string]fieldSet{"recipients": wrapFields}); err != nil {
		return nil, fail(CodeMalformed, "envelope: %v", err)
	}
	var env wireEnvelope
	if err := strictUnmarshal(text, &env); err != nil {
		return nil, fail(CodeMalformed, "envelope: %v", err)
	}
	if env.Header == "" {
		return nil, fail(CodeMalformed, "header missing")
	}
	if len(env.Recipients) == 0 {
		return nil, fail(CodeMalformed, "no recipients")
	}
	if len(env.Recipients) > MaxRecipients {
		return nil, fail(CodeMalformed, "too many recipients")
	}
	for _, w := range env.Recipients {
		if !keyIDPattern.MatchString(w.KID) {
			return nil, fail(CodeMalformed, "recipient kid is not 64 hex characters")
		}
		// Every wrap is decoded, not only the one this reader opens, so a
		// record one opener accepts the other doesn't refuse. A wrap with
		// an enc is an X25519 wrap; one without, a KMS wrap.
		if w.Enc != nil {
			if _, err := decodeB64(*w.Enc, keyLen); err != nil {
				return nil, err
			}
			if _, err := decodeB64(w.CT, wrappedLen); err != nil {
				return nil, err
			}
		} else if _, err := decodeB64(w.CT, KMSWrapLen); err != nil {
			return nil, err
		}
	}
	if env.Ciphertext != nil {
		ct, err := decodeB64(*env.Ciphertext, -1)
		if err != nil {
			return nil, err
		}
		env.ciphertext = ct
	}
	return &env, nil
}

func parseHeader(text []byte) (*Header, error) {
	if err := strictJSON(text, headerFields, map[string]fieldSet{
		"suite": suiteFields, "recipients": recipientFields, "keySets": keySetFields,
	}); err != nil {
		return nil, fail(CodeMalformed, "header: %v", err)
	}
	var h Header
	if err := strictUnmarshal(text, &h); err != nil {
		return nil, fail(CodeMalformed, "header: %v", err)
	}
	// Which recipients carry a keyArn at all, so an empty one is not read as
	// absent.
	var present struct {
		Recipients []map[string]json.RawMessage `json:"recipients"`
	}
	if err := json.Unmarshal(text, &present); err != nil || len(present.Recipients) != len(h.Recipients) {
		return nil, fail(CodeMalformed, "header recipients unreadable")
	}
	if h.Format != Format {
		return nil, fail(CodeUnsupported, "unknown format %q", h.Format)
	}
	if !knownKind(h.Kind) {
		return nil, fail(CodeUnsupported, "unknown kind %q", h.Kind)
	}
	if h.Suite != (Suite{KEM: suiteKEM, KDF: suiteKDF, AEAD: suiteAEAD}) {
		return nil, fail(CodeUnsupported, "unsupported HPKE suite")
	}
	if h.Commitment != Commitment {
		return nil, fail(CodeUnsupported, "unsupported commitment %q", h.Commitment)
	}
	if h.Record == "" {
		return nil, fail(CodeMalformed, "record missing")
	}
	if len(h.Organizations) == 0 {
		return nil, fail(CodeMalformed, "organizations missing")
	}
	for _, o := range h.Organizations {
		if o == "" {
			return nil, fail(CodeMalformed, "empty organization")
		}
	}
	if len(h.Recipients) == 0 {
		return nil, fail(CodeMalformed, "header recipients missing")
	}
	if len(h.Recipients) > MaxRecipients {
		return nil, fail(CodeMalformed, "too many recipients")
	}
	orgSeen := map[string]bool{}
	for _, o := range h.Organizations {
		if orgSeen[o] {
			return nil, fail(CodeMalformed, "duplicate organization")
		}
		orgSeen[o] = true
	}
	orgHasRecipient := map[string]bool{}
	for i, r := range h.Recipients {
		_, hasARN := present.Recipients[i]["keyArn"]
		if !keyIDPattern.MatchString(r.KID) {
			return nil, fail(CodeMalformed, "header recipient kid is not 64 hex characters")
		}
		if !orgSeen[r.Org] {
			return nil, fail(CodeMalformed, "header recipient names an unlisted organization")
		}
		switch r.Type {
		case TypeX25519:
			if hasARN {
				return nil, fail(CodeMalformed, "only an aws-kms-rsa recipient has a keyArn")
			}
		case TypeAWSKMSRSA:
			if !IsKMSKeyARN(r.KeyARN) {
				return nil, fail(CodeMalformed, "an aws-kms-rsa recipient needs a full KMS key ARN")
			}
		default:
			return nil, fail(CodeUnsupported, "unknown recipient type %q", r.Type)
		}
		orgHasRecipient[r.Org] = true
	}
	keySetOrgs := map[string]bool{}
	for _, k := range h.KeySets {
		if !orgSeen[k.Org] || keySetOrgs[k.Org] || k.Version < 0 {
			return nil, fail(CodeMalformed, "organizations, keySets and recipients disagree")
		}
		keySetOrgs[k.Org] = true
	}
	if len(keySetOrgs) != len(orgSeen) || len(orgHasRecipient) != len(orgSeen) {
		return nil, fail(CodeMalformed, "organizations, keySets and recipients disagree")
	}
	if !keyIDPattern.MatchString(h.KeyCommitment) {
		return nil, fail(CodeMalformed, "keyCommitment is not 64 hex characters")
	}
	if HasPayload(h.Kind) {
		if h.Nonce == nil {
			return nil, fail(CodeMalformed, "a %s object needs a nonce", h.Kind)
		}
		if _, err := decodeB64(*h.Nonce, nonceLen); err != nil {
			return nil, err
		}
		if h.Padding == nil || *h.Padding != Padding {
			return nil, fail(CodeUnsupported, "unsupported padding")
		}
	} else if h.Nonce != nil || h.Padding != nil {
		return nil, fail(CodeMalformed, "a commitment-key object has no nonce or padding")
	}
	if h.SealedAt == "" {
		return nil, fail(CodeMalformed, "sealedAt missing")
	}
	return &h, nil
}

// strictUnmarshal refuses unknown fields and trailing data.
func strictUnmarshal(data []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return err
	}
	if dec.More() {
		return errors.New("trailing data")
	}
	return nil
}

// decodeB64 accepts canonical padded base64 only; want < 0 means any length.
func decodeB64(text string, want int) ([]byte, error) {
	raw, err := base64.StdEncoding.Strict().DecodeString(text)
	if err != nil || base64.StdEncoding.EncodeToString(raw) != text {
		return nil, fail(CodeMalformed, "not canonical base64")
	}
	if want >= 0 && len(raw) != want {
		return nil, fail(CodeMalformed, "expected %d bytes, got %d", want, len(raw))
	}
	if want < 0 && len(raw) < gcmTagBytes {
		return nil, fail(CodeMalformed, "ciphertext shorter than its tag")
	}
	return raw, nil
}

// padmeLength rounds n up so only its top floor(log2(floor(log2 n))) + 1
// bits can vary (PADMÉ).
func padmeLength(n int) int {
	if n < 2 {
		return n
	}
	e := bits.Len(uint(n)) - 1
	s := bits.Len(uint(e))
	mask := (1 << (e - s)) - 1
	return (n + mask) &^ mask
}

// unpad strips one 0x80 and the zeros after it, and checks the length is the
// one the sealer pads to: PADMÉ(max(L + 1, 256)).
func unpad(padded []byte) ([]byte, bool) {
	end := len(padded) - 1
	for end >= 0 && padded[end] == 0 {
		end--
	}
	if end < 0 || padded[end] != 0x80 || len(padded) != padmeLength(max(end+1, minPadded)) {
		return nil, false
	}
	return padded[:end], true
}

// fieldSet is the exact field names one JSON object may carry.
type fieldSet struct{ required, optional []string }

func (f fieldSet) allows(name string) bool {
	return contains(f.required, name) || contains(f.optional, name)
}

// strictJSON refuses an object whose field names aren't exactly top's (Go's
// decoder matches names case-insensitively and keeps the last duplicate), and
// applies nested's sets to the objects in those fields, or in the arrays
// those fields hold.
func strictJSON(data []byte, top fieldSet, nested map[string]fieldSet) error {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	if err := noDuplicateKeys(data); err != nil {
		return err
	}
	for name := range obj {
		if !top.allows(name) {
			return fmt.Errorf("unknown field %q", name)
		}
	}
	for _, name := range top.required {
		if _, ok := obj[name]; !ok {
			return fmt.Errorf("missing field %q", name)
		}
	}
	for name, set := range nested {
		raw, ok := obj[name]
		if !ok {
			continue
		}
		var items []json.RawMessage
		if bytes.HasPrefix(bytes.TrimSpace(raw), []byte("[")) {
			if err := json.Unmarshal(raw, &items); err != nil {
				return err
			}
		} else {
			items = []json.RawMessage{raw}
		}
		for _, item := range items {
			if err := strictJSON(item, set, nil); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
		}
	}
	return nil
}

// noDuplicateKeys walks data and refuses any object that repeats a key,
// compared case-insensitively, as Go's decoder would merge them.
var plainInteger = regexp.MustCompile(`^(0|[1-9][0-9]*)$`)

// maxSafeInteger is 2^53 - 1, the largest integer JSON readers in JavaScript
// hold exactly.
const maxSafeInteger = 1<<53 - 1

func noDuplicateKeys(data []byte) error {
	type frame struct {
		object    bool
		expectKey bool
		keys      map[string]bool
	}
	var stack []*frame
	valueDone := func() {
		if n := len(stack); n > 0 && stack[n-1].object {
			stack[n-1].expectKey = true
		}
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		// The format has no nulls, and every number in it is a non-negative
		// integer written plainly (no sign, fraction or exponent) that a
		// JavaScript reader holds exactly. Both openers refuse anything else,
		// so no two readers can see different values.
		if tok == nil {
			return errors.New("null is not allowed")
		}
		if num, ok := tok.(json.Number); ok {
			if !plainInteger.MatchString(string(num)) {
				return fmt.Errorf("number %s is not a plain non-negative integer", num)
			}
			if v, err := strconv.ParseUint(string(num), 10, 64); err != nil || v > maxSafeInteger {
				return fmt.Errorf("number %s is larger than 2^53 - 1", num)
			}
		}
		if n := len(stack); n > 0 && stack[n-1].object && stack[n-1].expectKey {
			if key, ok := tok.(string); ok {
				folded := strings.ToLower(key)
				if stack[n-1].keys[folded] {
					return fmt.Errorf("duplicate field %q", key)
				}
				stack[n-1].keys[folded] = true
				stack[n-1].expectKey = false
				continue
			}
		}
		switch t := tok.(type) {
		case json.Delim:
			switch t {
			case '{':
				stack = append(stack, &frame{object: true, expectKey: true, keys: map[string]bool{}})
			case '[':
				stack = append(stack, &frame{})
			default:
				stack = stack[:len(stack)-1]
				valueDone()
			}
		default:
			valueDone()
		}
	}
}

func openGCM(key, nonce, ciphertext, aad []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	g, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return g.Open(nil, nonce, ciphertext, aad)
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
