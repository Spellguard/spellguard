// SPDX-License-Identifier: Apache-2.0

package sealed

import (
	"bytes"
	"crypto/ecdh"
	"crypto/hpke"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const vectorDir = "../../testdata/sealed-v4"

type vectorKey struct {
	Name       string `json:"name"`
	Org        string `json:"org"`
	PrivateKey string `json:"privateKey"`
	PublicKey  string `json:"publicKey"`
	KID        string `json:"kid"`
}

type vectorRSAKey struct {
	Name            string `json:"name"`
	Org             string `json:"org"`
	PrivateKeyPKCS8 string `json:"privateKeyPkcs8"`
	PublicKeySPKI   string `json:"publicKeySpki"`
	KID             string `json:"kid"`
	KeyARN          string `json:"keyArn"`
}

type vectorRecipient struct {
	Name string `json:"name"`
	Org  string `json:"org"`
}

type vectorCase struct {
	Input struct {
		Kind       string            `json:"kind"`
		Record     string            `json:"record"`
		Recipients []vectorRecipient `json:"recipients"`
		Plaintext  string            `json:"plaintext"`
		Committed  string            `json:"committed"`
	} `json:"input"`
	Envelope       string `json:"envelope"`
	EnvelopeSHA256 string `json:"envelopeSha256"`
	Commitment     string `json:"commitment"`
}

// vectorOpenKey is a key to open with, in order; Unwrap "fails" makes its
// KMS holder refuse.
type vectorOpenKey struct {
	Name   string `json:"name"`
	Unwrap string `json:"unwrap"`
}

type negativeCase struct {
	Name     string `json:"name"`
	Envelope string `json:"envelope"`
	Key      string `json:"key"`
	// Keys, when set, are several keys tried in order (instead of Key).
	Keys    []vectorOpenKey `json:"keys"`
	KeyARN  string          `json:"keyArn"`
	Options struct {
		Kind           string       `json:"kind"`
		Record         string       `json:"record"`
		Organization   string       `json:"organization"`
		Trusted        []TrustedKey `json:"trusted"`
		EnvelopeSHA256 string       `json:"envelopeSha256"`
	} `json:"options"`
	Code string `json:"code"`
}

type vectors struct {
	Keys           []vectorKey    `json:"keys"`
	RSAKeys        []vectorRSAKey `json:"rsaKeys"`
	Archive        vectorCase     `json:"archive"`
	CommitmentKey  vectorCase     `json:"commitmentKey"`
	KMS            vectorCase     `json:"kms"`
	KMSFallthrough struct {
		Case  vectorCase `json:"case"`
		Opens []struct {
			Keys       []vectorOpenKey `json:"keys"`
			OpenedWith string          `json:"openedWith"`
		} `json:"opens"`
	} `json:"kmsFallthrough"`
	Kinds struct {
		PolicyChecks vectorCase `json:"policyChecks"`
		A2ATask      vectorCase `json:"a2aTask"`
		A2AMessage   vectorCase `json:"a2aMessage"`
	} `json:"kinds"`
	Negative     []negativeCase `json:"negative"`
	RSAKeyChecks []struct {
		Name string `json:"name"`
		SPKI string `json:"spki"`
		Code string `json:"code"`
		KID  string `json:"kid"`
	} `json:"rsaKeyChecks"`
}

// vectorRSA is the vectors' RSA key, standing in for an AWS KMS key.
func vectorRSA(t *testing.T, v *vectors, name string) (vectorRSAKey, *rsa.PrivateKey) {
	t.Helper()
	for _, k := range v.RSAKeys {
		if k.Name != name {
			continue
		}
		der, err := base64.StdEncoding.DecodeString(k.PrivateKeyPKCS8)
		if err != nil {
			t.Fatal(err)
		}
		parsed, err := x509.ParsePKCS8PrivateKey(der)
		if err != nil {
			t.Fatal(err)
		}
		return k, parsed.(*rsa.PrivateKey)
	}
	return vectorRSAKey{}, nil
}

// keysFor is how a vector's named key is handed to Open: an X25519 key, or a
// KMS key whose unwrapper decrypts with the vectors' RSA key for keyARN.
func keysFor(t *testing.T, v *vectors, keys map[string]*PrivateKey, name, keyARN string) ([]*PrivateKey, []KMSKey) {
	t.Helper()
	if k, ok := keys[name]; ok {
		return []*PrivateKey{k}, nil
	}
	r, priv := vectorRSA(t, v, name)
	if priv == nil {
		t.Fatalf("no key %s", name)
	}
	if keyARN == "" {
		keyARN = r.KeyARN
	}
	return nil, []KMSKey{{KID: r.KID, KeyARN: keyARN, Unwrapper: LocalRSAUnwrapper(priv, keyARN)}}
}

// errVectorHolder is what a vector's failing KMS holder answers.
var errVectorHolder = errors.New("DisabledException: the key is disabled (vector)")

// keysForAll is keysFor for several keys, in order; a KMS key whose Unwrap
// is "fails" gets a holder that refuses.
func keysForAll(t *testing.T, v *vectors, keys map[string]*PrivateKey, list []vectorOpenKey) ([]*PrivateKey, []KMSKey) {
	t.Helper()
	var priv []*PrivateKey
	var kms []KMSKey
	for _, k := range list {
		p, m := keysFor(t, v, keys, k.Name, "")
		priv = append(priv, p...)
		if k.Unwrap == "fails" {
			if len(m) != 1 {
				t.Fatalf("%s is no KMS key", k.Name)
			}
			m[0].Unwrapper = UnwrapperFunc(func(string, []byte) ([]byte, error) { return nil, errVectorHolder })
		}
		kms = append(kms, m...)
	}
	return priv, kms
}

// trustOf names the trust entry of every recipient of a vector case.
func trustOf(t *testing.T, v *vectors, meta map[string]vectorKey, c vectorCase) []TrustedKey {
	t.Helper()
	var out []TrustedKey
	for _, r := range c.Input.Recipients {
		if k, ok := meta[r.Name]; ok {
			out = append(out, TrustX25519(k.KID))
			continue
		}
		rk, _ := vectorRSA(t, v, r.Name)
		out = append(out, TrustedKey{KID: rk.KID, Type: TypeAWSKMSRSA, KeyARN: rk.KeyARN})
	}
	return out
}

func loadVectors(t *testing.T) (*vectors, map[string]*PrivateKey, map[string]vectorKey) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(vectorDir, "vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v vectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	keys := map[string]*PrivateKey{}
	meta := map[string]vectorKey{}
	for _, k := range v.Keys {
		priv, err := ParsePrivateKey([]byte(k.PrivateKey))
		if err != nil {
			t.Fatalf("%s: %v", k.Name, err)
		}
		if priv.ID() != k.KID || hex.EncodeToString(priv.PublicKey()) != k.PublicKey {
			t.Fatalf("%s: derived key id or public key differs from the vector", k.Name)
		}
		keys[k.Name] = priv
		meta[k.Name] = k
	}
	return &v, keys, meta
}

func trustedOf(meta map[string]vectorKey, names []string) []TrustedKey {
	var out []TrustedKey
	for _, n := range names {
		out = append(out, TrustX25519(meta[n].KID))
	}
	return out
}

// The official RFC 9180 vector for this exact suite (mode_base, KEM 0x0020,
// KDF 0x0001, AEAD 0x0002), from the CFRG repository's test-vectors.json.
func TestRFC9180VectorForTheSuite(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(vectorDir, "rfc9180-base-x25519-sha256-aes256gcm.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		KEM         int    `json:"kem_id"`
		KDF         int    `json:"kdf_id"`
		AEAD        int    `json:"aead_id"`
		Info        string `json:"info"`
		SkRm        string `json:"skRm"`
		Enc         string `json:"enc"`
		Encryptions []struct {
			Aad, Ct, Pt string
		} `json:"encryptions"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if v.KEM != suiteKEM || v.KDF != suiteKDF || v.AEAD != suiteAEAD {
		t.Fatalf("vector is for suite %d/%d/%d", v.KEM, v.KDF, v.AEAD)
	}
	h := func(s string) []byte {
		b, err := hex.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	sk, err := ecdh.X25519().NewPrivateKey(h(v.SkRm))
	if err != nil {
		t.Fatal(err)
	}
	priv, err := hpke.NewDHKEMPrivateKey(sk)
	if err != nil {
		t.Fatal(err)
	}
	r, err := hpke.NewRecipient(h(v.Enc), priv, hpke.HKDFSHA256(), hpke.AES256GCM(), h(v.Info))
	if err != nil {
		t.Fatal(err)
	}
	for i, e := range v.Encryptions {
		pt, err := r.Open(h(e.Aad), h(e.Ct))
		if err != nil || !bytes.Equal(pt, h(e.Pt)) {
			t.Fatalf("encryption %d: %v", i, err)
		}
	}
}

func TestOpensEveryPositiveVectorWithEveryRecipientKey(t *testing.T) {
	v, keys, meta := loadVectors(t)
	cases := map[string]vectorCase{
		"archive": v.Archive, "commitment-key": v.CommitmentKey, "kms": v.KMS,
		"policy-checks": v.Kinds.PolicyChecks, "a2a-task": v.Kinds.A2ATask, "a2a-message": v.Kinds.A2AMessage,
	}
	for label, c := range cases {
		for _, r := range c.Input.Recipients {
			t.Run(label+"/"+r.Name, func(t *testing.T) {
				priv, kms := keysFor(t, v, keys, r.Name, "")
				opened, err := Open([]byte(c.Envelope), priv, Options{
					Kind:           c.Input.Kind,
					Record:         c.Input.Record,
					Organization:   r.Org,
					Trusted:        trustOf(t, v, meta, c),
					KMS:            kms,
					EnvelopeSHA256: c.EnvelopeSHA256,
				})
				if err != nil {
					t.Fatal(err)
				}
				if EnvelopeSHA256([]byte(c.Envelope)) != c.EnvelopeSHA256 {
					t.Fatal("the vector's envelope hash differs")
				}
				if string(opened.Plaintext) != c.Input.Plaintext {
					t.Fatalf("plaintext differs: %q", opened.Plaintext)
				}
				if HasRecordCommitment(c.Input.Kind) {
					if !opened.CommitmentMatches([]byte(c.Input.Committed), c.Commitment) {
						t.Fatal("commitment does not verify")
					}
					if opened.CommitmentMatches([]byte(c.Input.Committed+" "), c.Commitment) {
						t.Fatal("commitment verified different content")
					}
				} else if c.Commitment != "" || opened.CommitmentMatches(nil, "") {
					t.Fatal("a kind without a record commitment has one")
				}
			})
		}
	}
}

func TestRefusesEveryNegativeVector(t *testing.T) {
	v, keys, _ := loadVectors(t)
	if len(v.Negative) == 0 {
		t.Fatal("no negative vectors")
	}
	for _, n := range v.Negative {
		t.Run(n.Name, func(t *testing.T) {
			priv, kms := keysFor(t, v, keys, n.Key, n.KeyARN)
			if n.Keys != nil {
				priv, kms = keysForAll(t, v, keys, n.Keys)
			}
			_, err := Open([]byte(n.Envelope), priv, Options{
				Kind:           n.Options.Kind,
				Record:         n.Options.Record,
				Organization:   n.Options.Organization,
				Trusted:        n.Options.Trusted,
				KMS:            kms,
				EnvelopeSHA256: n.Options.EnvelopeSHA256,
			})
			var se *Error
			if !errors.As(err, &se) {
				t.Fatalf("want refusal %s, got %v", n.Code, err)
			}
			if string(se.Code) != n.Code {
				t.Fatalf("want %s, got %s (%s)", n.Code, se.Code, se.Message)
			}
		})
	}
}

// A record sealed to two KMS keys opens with the second when the first key's
// holder can't unwrap (a disabled key, a refused role, a counterparty's key
// out of reach), in either order; when neither can, the first failure is the
// answer.
func TestAKMSKeyItsHolderCantUseFallsThrough(t *testing.T) {
	v, keys, meta := loadVectors(t)
	f := v.KMSFallthrough
	if len(f.Opens) == 0 {
		t.Fatal("no fallthrough vectors")
	}
	opts := Options{
		Kind: KindArchive, Record: f.Case.Input.Record, Organization: f.Case.Input.Recipients[0].Org,
		Trusted: trustOf(t, v, meta, f.Case),
	}
	for _, o := range f.Opens {
		t.Run(o.Keys[0].Name+" fails", func(t *testing.T) {
			priv, kms := keysForAll(t, v, keys, o.Keys)
			opts := opts
			opts.KMS = kms
			opened, err := Open([]byte(f.Case.Envelope), priv, opts)
			if err != nil {
				t.Fatal(err)
			}
			if opened.KeyID != o.OpenedWith || string(opened.Plaintext) != f.Case.Input.Plaintext ||
				!opened.CommitmentMatches(opened.Plaintext, f.Case.Commitment) {
				t.Fatalf("opened with %s, want %s", opened.KeyID, o.OpenedWith)
			}
		})
	}
	all := append([]vectorOpenKey(nil), f.Opens[0].Keys...)
	for i := range all {
		all[i].Unwrap = "fails"
	}
	_, kms := keysForAll(t, v, keys, all)
	opts.KMS = kms
	_, err := Open([]byte(f.Case.Envelope), nil, opts)
	if codeOfErr(err) != CodeUnwrapFailed || !errors.Is(err, errVectorHolder) {
		t.Fatalf("neither opens: %v", err)
	}
}

// A holder that answers wrongly (refuses the wrap as not for its key,
// answers for another key, or with the wrong length: ErrWrongAnswer) ends
// the open there: the record's other KMS key is never tried, so it can't
// hide a tampered or misdirected answer.
func TestAWrongAnswerFromTheHolderIsFinal(t *testing.T) {
	v, keys, meta := loadVectors(t)
	f := v.KMSFallthrough
	first, _ := vectorRSA(t, v, "org-a aws kms key")
	second, secondPriv := vectorRSA(t, v, "org-a aws kms key 2")
	secondCalls := 0
	_, kms := keysForAll(t, v, keys, []vectorOpenKey{{Name: first.Name}})
	for _, wrong := range []error{
		fmt.Errorf("KMS answered for another key: %w", ErrWrongAnswer),
		fmt.Errorf("KMS returned 32 bytes for the wrap, not 64: %w", ErrWrongAnswer),
	} {
		kms[0].Unwrapper = UnwrapperFunc(func(string, []byte) ([]byte, error) { return nil, wrong })
		_, err := Open([]byte(f.Case.Envelope), nil, Options{
			Kind: KindArchive, Record: f.Case.Input.Record, Organization: first.Org,
			Trusted: trustOf(t, v, meta, f.Case),
			KMS: []KMSKey{kms[0], {KID: second.KID, KeyARN: second.KeyARN, Unwrapper: UnwrapperFunc(func(arn string, wrap []byte) ([]byte, error) {
				secondCalls++
				return LocalRSAUnwrapper(secondPriv, second.KeyARN).Unwrap(arn, wrap)
			})}},
		})
		if codeOfErr(err) != CodeUnwrapFailed || !errors.Is(err, ErrWrongAnswer) || secondCalls != 0 {
			t.Fatalf("%v: err %v, second key called %d times", wrong, err, secondCalls)
		}
	}
}

// A payload that doesn't decode is refused when the envelope is read: before
// the trust check, and before any KMS call (TypeScript refuses it there too).
func TestAMalformedPayloadCostsNoKMSCall(t *testing.T) {
	v, _, meta := loadVectors(t)
	rk, priv := vectorRSA(t, v, "org-a aws kms key")
	var env map[string]any
	if err := json.Unmarshal([]byte(v.KMS.Envelope), &env); err != nil {
		t.Fatal(err)
	}
	ct := env["ciphertext"].(string)
	env["ciphertext"] = strings.TrimSuffix(ct, "=")
	if env["ciphertext"] == ct {
		t.Fatal("the vector's ciphertext has no padding to drop")
	}
	broken, _ := json.Marshal(env)
	calls := 0
	_, err := Open(broken, nil, Options{
		Kind: KindArchive, Record: v.KMS.Input.Record, Organization: rk.Org,
		Trusted: trustOf(t, v, meta, v.KMS),
		KMS: []KMSKey{{KID: rk.KID, KeyARN: rk.KeyARN, Unwrapper: UnwrapperFunc(func(arn string, wrap []byte) ([]byte, error) {
			calls++
			return LocalRSAUnwrapper(priv, rk.KeyARN).Unwrap(arn, wrap)
		})}},
	})
	if codeOfErr(err) != CodeMalformed || calls != 0 {
		t.Fatalf("err %v after %d KMS calls", err, calls)
	}
}

// The version probe reads the member named exactly "version" as a number,
// the way JSON.parse does; anything but a plain 4 is then malformed.
func TestIsSealedEnvelopeReadsTheExactVersionMember(t *testing.T) {
	for text, want := range map[string]bool{
		`{"version":4}`:                true,
		`{"version":4.0}`:              true,
		`{"version":4e0}`:              true,
		`{"version":3,"version":4}`:    true,
		`{"version":4,"version":3}`:    false,
		`{"Version":4}`:                false,
		`{"version":"4"}`:              false,
		`{"version":4} trailing`:       false,
		`[{"version":4}]`:              false,
		`{"version":40}`:               false,
		`{"versions":4,"x":"version"}`: false,
	} {
		if got := IsSealedEnvelope([]byte(text)); got != want {
			t.Errorf("IsSealedEnvelope(%s) = %v, want %v", text, got, want)
		}
	}
}

func TestUntrustedRefusalNamesTheKeys(t *testing.T) {
	v, keys, meta := loadVectors(t)
	first := v.Archive.Input.Recipients[0].Name
	_, err := Open([]byte(v.Archive.Envelope), []*PrivateKey{keys[first]}, Options{
		Kind:         KindArchive,
		Record:       v.Archive.Input.Record,
		Organization: meta[first].Org,
		Trusted:      trustedOf(meta, []string{first}),
	})
	var se *Error
	if !errors.As(err, &se) || se.Code != CodeUntrustedRecipient || len(se.Untrusted) != 2 || se.Untrusted[0].Type != TypeX25519 {
		t.Fatalf("want the two untrusted recipients named, got %v", err)
	}
}

func TestKMSRecordOpensOnlyThroughTheTrustedARN(t *testing.T) {
	v, keys, meta := loadVectors(t)
	rk, priv := vectorRSA(t, v, "org-a aws kms key")
	var calls []string
	u := UnwrapperFunc(func(arn string, wrap []byte) ([]byte, error) {
		calls = append(calls, arn)
		return LocalRSAUnwrapper(priv, rk.KeyARN).Unwrap(arn, wrap)
	})
	opts := Options{
		Kind: KindArchive, Record: v.KMS.Input.Record, Organization: rk.Org,
		Trusted: trustOf(t, v, meta, v.KMS),
		KMS:     []KMSKey{{KID: rk.KID, KeyARN: rk.KeyARN, Unwrapper: u}},
	}
	opened, err := Open([]byte(v.KMS.Envelope), nil, opts)
	if err != nil || opened.KeyID != rk.KID || len(calls) != 1 || calls[0] != rk.KeyARN {
		t.Fatalf("opened=%v err=%v calls=%v", opened, err, calls)
	}
	// A key file goes first: no KMS call.
	calls = nil
	if _, err := Open([]byte(v.KMS.Envelope), []*PrivateKey{keys["org-a offline backup"]}, opts); err != nil || len(calls) != 0 {
		t.Fatalf("err=%v calls=%v", err, calls)
	}
	// A held KMS key registered under another ARN is not the trusted key.
	other := opts
	other.KMS = []KMSKey{{KID: rk.KID, KeyARN: rk.KeyARN + "0", Unwrapper: u}}
	calls = nil
	if _, err := Open([]byte(v.KMS.Envelope), nil, other); codeOfErr(err) != CodeNoMatchingKey || len(calls) != 0 {
		t.Fatalf("err=%v calls=%v", err, calls)
	}
	// Untrusted: refused before any KMS call.
	untrusted := opts
	untrusted.Trusted = trustOf(t, v, meta, v.KMS)[1:]
	if _, err := Open([]byte(v.KMS.Envelope), nil, untrusted); codeOfErr(err) != CodeUntrustedRecipient || len(calls) != 0 {
		t.Fatalf("err=%v calls=%v", err, calls)
	}
	// A KMS refusal is an unwrap failure carrying its cause.
	denied := errors.New("AccessDeniedException")
	refusing := opts
	refusing.KMS = []KMSKey{{KID: rk.KID, KeyARN: rk.KeyARN, Unwrapper: UnwrapperFunc(func(string, []byte) ([]byte, error) { return nil, denied })}}
	if _, err := Open([]byte(v.KMS.Envelope), nil, refusing); codeOfErr(err) != CodeUnwrapFailed || !errors.Is(err, denied) {
		t.Fatalf("err=%v", err)
	}
}

func codeOfErr(err error) Code {
	var se *Error
	if errors.As(err, &se) {
		return se.Code
	}
	return ""
}

func TestRSAKeyCheckVectors(t *testing.T) {
	v, _, _ := loadVectors(t)
	if len(v.RSAKeyChecks) == 0 {
		t.Fatal("no RSA key vectors")
	}
	for _, c := range v.RSAKeyChecks {
		t.Run(c.Name, func(t *testing.T) {
			spki, err := base64.StdEncoding.DecodeString(c.SPKI)
			if err != nil {
				t.Fatal(err)
			}
			kid, err := CheckRSAKMSRecipientKey(spki)
			if c.KID != "" {
				if err != nil || kid != c.KID {
					t.Fatalf("kid %s err %v, want %s", kid, err, c.KID)
				}
				return
			}
			if got := codeOfErr(err); string(got) != c.Code {
				t.Fatalf("got %q (%v), want %s", got, err, c.Code)
			}
		})
	}
}

// Every RSA key whose private half is in this repository is on the list,
// derived from that private key; the TypeScript list matches (keys.test.ts).
func TestPublishedRSAKeysAreDerivedFromTheirPrivateKeys(t *testing.T) {
	v, _, _ := loadVectors(t)
	derived := map[string]bool{}
	for _, k := range v.RSAKeys {
		_, priv := vectorRSA(t, v, k.Name)
		spki, _ := x509.MarshalPKIXPublicKey(&priv.PublicKey)
		derived[RSAKMSKeyID(spki)] = true
	}
	if len(derived) != len(publishedRSAKeys) {
		t.Fatalf("derived %v, listed %v", derived, publishedRSAKeys)
	}
	for kid := range derived {
		if !publishedRSAKeys[kid] {
			t.Fatalf("%s is not on the published list", kid)
		}
		if !IsPublishedRSAKey(kid) {
			t.Fatalf("IsPublishedRSAKey(%q) = false, want true", kid)
		}
		if !IsPublishedRSAKey(strings.ToUpper(kid)) {
			t.Fatalf("IsPublishedRSAKey(uppercase %q) = false, want true", kid)
		}
		mixed := strings.ToUpper(kid[:8]) + kid[8:]
		if !IsPublishedRSAKey(mixed) {
			t.Fatalf("IsPublishedRSAKey(mixed %q) = false, want true", mixed)
		}
	}
	if IsPublishedRSAKey(strings.Repeat("0", 64)) {
		t.Fatal("zero key id reported as published")
	}
}

func TestKMSKeyARNShape(t *testing.T) {
	key := "1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9"
	for _, ok := range []string{
		"arn:aws:kms:us-east-1:111122223333:key/" + key,
		"arn:aws:kms:xx-east-9:111122223333:key/" + key,
		"arn:aws:kms:eu-west-1:111122223333:key/mrk-0123456789abcdef0123456789abcdef",
	} {
		if !IsKMSKeyARN(ok) {
			t.Fatalf("refused %s", ok)
		}
	}
	for _, bad := range []string{
		"arn:aws:kms:us-east-1:111122223333:alias/archive",
		key,
		"arn:aws-us-gov:kms:us-gov-west-1:111122223333:key/" + key,
		"arn:aws-cn:kms:cn-north-1:111122223333:key/" + key,
		"arn:aws:kms:cn-north-1:111122223333:key/" + key,
		"arn:aws:kms:us-east-1:111122223333:key/" + "1F2E3D4C-5B6A-4978-8695-A4B3C2D1E0F9",
		"arn:aws:kms:us-east-1:111122223333:key/" + key + " ",
	} {
		if IsKMSKeyARN(bad) {
			t.Fatalf("accepted %s", bad)
		}
	}
}

// The same table the TypeScript sealer's test checks, so the two can't drift.
func TestPadmeLength(t *testing.T) {
	for _, c := range [][2]int{{256, 256}, {257, 272}, {1000, 1024}, {1025, 1088}, {5000, 5120}, {65537, 67584}} {
		if got := padmeLength(c[0]); got != c[1] {
			t.Fatalf("padme(%d) = %d, want %d", c[0], got, c[1])
		}
	}
}

func TestCanonicalPublicKeys(t *testing.T) {
	p := bytes.Repeat([]byte{0xff}, 32)
	p[0], p[31] = 0xed, 0x7f // 2^255 - 19, little-endian
	if IsCanonicalPublicKey(p) {
		t.Fatal("u = p accepted")
	}
	p[0] = 0xec
	if !IsCanonicalPublicKey(p) {
		t.Fatal("u = p - 1 refused")
	}
	high := make([]byte, 32)
	high[0], high[31] = 9, 0x80
	if IsCanonicalPublicKey(high) {
		t.Fatal("high bit accepted")
	}
	if _, err := ParsePublicKey(hex.EncodeToString(high)); err == nil {
		t.Fatal("ParsePublicKey accepted a non-canonical key")
	}
}

func TestKeyFilesRoundTrip(t *testing.T) {
	k, err := GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	pemBytes, err := k.MarshalPEM()
	if err != nil {
		t.Fatal(err)
	}
	back, err := ParsePrivateKey(pemBytes)
	if err != nil || back.ID() != k.ID() {
		t.Fatalf("PEM round trip: %v", err)
	}
	if _, err := ParsePublicKey(hex.EncodeToString(k.PublicKey())); err != nil {
		t.Fatalf("a real public key was refused: %v", err)
	}
	if _, err := ParsePublicKey(hex.EncodeToString(make([]byte, 32))); err == nil {
		t.Fatal("the all-zero (low-order) point was accepted")
	}
	if _, err := ParsePrivateKey([]byte("-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n")); err == nil {
		t.Fatal("a public key PEM was accepted as a private key")
	}
}

func TestParsePrivateKeyPEMTakesOnlyPEM(t *testing.T) {
	k, err := GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	pemBytes, err := k.MarshalPEM()
	if err != nil {
		t.Fatal(err)
	}
	back, err := ParsePrivateKeyPEM(pemBytes)
	if err != nil || back.ID() != k.ID() {
		t.Fatalf("PEM: %v", err)
	}
	// A public key pasted where the private key belongs: 64 hex characters.
	if _, err := ParsePrivateKeyPEM([]byte(hex.EncodeToString(k.PublicKey()) + "\n")); err == nil {
		t.Fatal("64 hex characters were accepted where only a PEM key may be registered")
	}
}
