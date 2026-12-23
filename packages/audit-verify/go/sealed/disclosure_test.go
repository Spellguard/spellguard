// SPDX-License-Identifier: Apache-2.0

package sealed

import (
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type disclosureVector struct {
	Archive    vectorCase     `json:"archive"`
	Checks     vectorCase     `json:"checks"`
	Disclosure Disclosure     `json:"disclosure"`
	AAD        string         `json:"aad"`
	ChecksAAD  string         `json:"checksAad"`
	Wrap       DisclosureWrap `json:"wrap"`
	ChecksWrap DisclosureWrap `json:"checksWrap"`
}

type disclosureNegative struct {
	Name       string         `json:"name"`
	Disclosure Disclosure     `json:"disclosure"`
	Wrap       DisclosureWrap `json:"wrap"`
	Checks     *struct {
		Envelope string         `json:"envelope"`
		Record   string         `json:"record"`
		Wrap     DisclosureWrap `json:"wrap"`
	} `json:"checks"`
	Code string `json:"code"`
}

type disclosureVectors struct {
	Disclosure           disclosureVector     `json:"disclosure"`
	DisclosureKMS        disclosureVector     `json:"disclosureKms"`
	DisclosureWithChecks disclosureVector     `json:"disclosureWithChecks"`
	DisclosureNegative   []disclosureNegative `json:"disclosureNegative"`
}

func loadDisclosureVectors(t *testing.T) disclosureVectors {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(vectorDir, "vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v disclosureVectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func loadDisclosureVector(t *testing.T) (disclosureVector, map[string]*PrivateKey) {
	t.Helper()
	_, keys, _ := loadVectors(t)
	raw, err := os.ReadFile(filepath.Join(vectorDir, "vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Disclosure disclosureVector `json:"disclosure"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v.Disclosure, keys
}

var disclosureNow = time.Date(2026, 12, 1, 20, 0, 0, 0, time.UTC)

func codeOf(err error) Code {
	var se *Error
	if errors.As(err, &se) {
		return se.Code
	}
	if err == nil {
		return "ok"
	}
	return Code("other: " + err.Error())
}

func TestDisclosureAADMatchesTheVector(t *testing.T) {
	v, _ := loadDisclosureVector(t)
	if got := hex.EncodeToString(v.Disclosure.AAD()); got != v.AAD {
		t.Fatalf("AAD differs from the TypeScript generator's:\n got %s\nwant %s", got, v.AAD)
	}
}

func TestOpenDisclosedOpensTheVector(t *testing.T) {
	v, keys := loadDisclosureVector(t)
	opened, err := OpenDisclosed([]byte(v.Archive.Envelope), v.Wrap, keys["spellguard support (test)"], DisclosedOptions{
		Record: v.Archive.Input.Record, Disclosure: v.Disclosure, Now: disclosureNow,
	})
	if err != nil {
		t.Fatalf("support could not open the disclosed vector: %v", err)
	}
	if string(opened.Plaintext) != v.Archive.Input.Plaintext {
		t.Fatalf("plaintext differs: %s", opened.Plaintext)
	}
	if !opened.CommitmentMatches(opened.Plaintext, v.Archive.Commitment) {
		t.Fatal("the keyed commitment of the disclosed record does not match")
	}
}

// The disclosures @spellguard/sealed-archive's buildDisclosureWrap built: a
// key file's, a KMS key's (master from the KMS unwrap), and one that covers
// the row's policy checks too. Support's opener reads each.
func TestOpenDisclosedOpensTheTypeScriptBuiltDisclosures(t *testing.T) {
	all := loadDisclosureVectors(t)
	_, keys := loadDisclosureVector(t)
	support := keys["spellguard support (test)"]
	for name, v := range map[string]disclosureVector{"x25519": all.Disclosure, "kms": all.DisclosureKMS} {
		t.Run(name, func(t *testing.T) {
			if got := hex.EncodeToString(v.Disclosure.AAD()); got != v.AAD {
				t.Fatalf("AAD differs:\n got %s\nwant %s", got, v.AAD)
			}
			opened, err := OpenDisclosed([]byte(v.Archive.Envelope), v.Wrap, support, DisclosedOptions{
				Record: v.Archive.Input.Record, Disclosure: v.Disclosure, Now: disclosureNow,
			})
			if err != nil {
				t.Fatal(err)
			}
			if string(opened.Plaintext) != v.Archive.Input.Plaintext || !opened.CommitmentMatches(opened.Plaintext, v.Archive.Commitment) {
				t.Fatal("the disclosed record differs")
			}
		})
	}
	w := all.DisclosureWithChecks
	if got := hex.EncodeToString(w.Disclosure.ObjectAAD(KindPolicyChecks, w.Disclosure.ChecksEnvelopeSHA256)); got != w.ChecksAAD {
		t.Fatalf("checks AAD differs:\n got %s\nwant %s", got, w.ChecksAAD)
	}
	opened, err := OpenDisclosed([]byte(w.Archive.Envelope), w.Wrap, support, DisclosedOptions{
		Record: w.Archive.Input.Record, Disclosure: w.Disclosure, Now: disclosureNow,
		Checks: &DisclosedChecks{Envelope: []byte(w.Checks.Envelope), Record: w.Checks.Input.Record, Wrap: w.ChecksWrap},
	})
	if err != nil {
		t.Fatal(err)
	}
	if string(opened.Plaintext) != w.Archive.Input.Plaintext || opened.Checks == nil || string(opened.Checks.Plaintext) != w.Checks.Input.Plaintext {
		t.Fatalf("record %q checks %+v", opened.Plaintext, opened.Checks)
	}
}

func TestOpenDisclosedRefusesEveryChecksNegative(t *testing.T) {
	all := loadDisclosureVectors(t)
	_, keys := loadDisclosureVector(t)
	w := all.DisclosureWithChecks
	if len(all.DisclosureNegative) == 0 {
		t.Fatal("no negatives")
	}
	for _, n := range all.DisclosureNegative {
		t.Run(n.Name, func(t *testing.T) {
			opts := DisclosedOptions{Record: w.Archive.Input.Record, Disclosure: n.Disclosure, Now: disclosureNow}
			if n.Checks != nil {
				opts.Checks = &DisclosedChecks{Envelope: []byte(n.Checks.Envelope), Record: n.Checks.Record, Wrap: n.Checks.Wrap}
			}
			_, err := OpenDisclosed([]byte(w.Archive.Envelope), n.Wrap, keys["spellguard support (test)"], opts)
			if got := codeOf(err); string(got) != n.Code {
				t.Fatalf("got %s, want %s", got, n.Code)
			}
		})
	}
}

func TestDiscloseWithChecksAndWithAKMSKeyRoundTrip(t *testing.T) {
	all := loadDisclosureVectors(t)
	v, keys, meta := loadVectors(t)
	support := freshSupportKey(t)
	w := all.DisclosureWithChecks
	owner := keys["org-a laptop"]
	d := Disclosure{
		OrganizationID: w.Disclosure.OrganizationID, LogID: w.Disclosure.LogID,
		DisclosureID: w.Disclosure.DisclosureID, SupportKeyID: support.ID(), ExpiresAt: w.Disclosure.ExpiresAt,
	}
	out, err := DiscloseWithChecks([]byte(w.Archive.Envelope), &ChecksObject{
		Envelope: []byte(w.Checks.Envelope), Record: w.Checks.Input.Record, EnvelopeSHA256: w.Checks.EnvelopeSHA256,
	}, []*PrivateKey{owner}, Options{
		Kind: KindArchive, Record: w.Archive.Input.Record, Organization: d.OrganizationID,
		Trusted: trustOf(t, v, meta, w.Archive),
	}, support.PublicKey(), d)
	if err != nil {
		t.Fatal(err)
	}
	if out.Disclosure.ChecksEnvelopeSHA256 != w.Checks.EnvelopeSHA256 || out.ChecksWrap == nil {
		t.Fatalf("%+v", out.Disclosure)
	}
	back, err := OpenDisclosed([]byte(w.Archive.Envelope), out.Wrap, support, DisclosedOptions{
		Record: w.Archive.Input.Record, Disclosure: out.Disclosure, Now: disclosureNow,
		Checks: &DisclosedChecks{Envelope: []byte(w.Checks.Envelope), Record: w.Checks.Input.Record, Wrap: *out.ChecksWrap},
	})
	if err != nil || string(back.Checks.Plaintext) != w.Checks.Input.Plaintext {
		t.Fatalf("support could not open both: %v", err)
	}

	// The KMS-sealed record, disclosed by an owner holding the KMS key.
	k := all.DisclosureKMS
	rk, priv := vectorRSA(t, v, "org-a aws kms key")
	d.SupportKeyID, d.DisclosureID = support.ID(), k.Disclosure.DisclosureID
	opened, done, wrap, err := Disclose([]byte(k.Archive.Envelope), nil, Options{
		Kind: KindArchive, Record: k.Archive.Input.Record, Organization: d.OrganizationID,
		Trusted: trustOf(t, v, meta, k.Archive),
		KMS:     []KMSKey{{KID: rk.KID, KeyARN: rk.KeyARN, Unwrapper: LocalRSAUnwrapper(priv, rk.KeyARN)}},
	}, support.PublicKey(), d)
	if err != nil || done.OwnerKeyID != rk.KID || opened.KeyID != rk.KID {
		t.Fatalf("err=%v owner=%s", err, done.OwnerKeyID)
	}
	if _, err := OpenDisclosed([]byte(k.Archive.Envelope), *wrap, support, DisclosedOptions{
		Record: k.Archive.Input.Record, Disclosure: done, Now: disclosureNow,
	}); err != nil {
		t.Fatal(err)
	}
}

func TestOpenDisclosedRefuses(t *testing.T) {
	v, keys := loadDisclosureVector(t)
	support := keys["spellguard support (test)"]
	envelope := []byte(v.Archive.Envelope)
	opts := func(mut func(*DisclosedOptions)) DisclosedOptions {
		o := DisclosedOptions{Record: v.Archive.Input.Record, Disclosure: v.Disclosure, Now: disclosureNow}
		if mut != nil {
			mut(&o)
		}
		return o
	}
	flip := func(b64 string) string {
		raw, _ := base64.StdEncoding.DecodeString(b64)
		raw[len(raw)-1] ^= 1
		return base64.StdEncoding.EncodeToString(raw)
	}
	otherUUID := "6c1e2f3a-0000-4000-8000-0000000000ff"
	cases := []struct {
		name     string
		envelope []byte
		wrap     DisclosureWrap
		key      *PrivateKey
		opts     DisclosedOptions
		code     Code
	}{
		{"an organization key, not the support key", envelope, v.Wrap, keys["org-a laptop"], opts(nil), CodeNoMatchingKey},
		{"tampered enc", envelope, DisclosureWrap{Enc: flip(v.Wrap.Enc), CT: v.Wrap.CT}, support, opts(nil), CodeUnwrapFailed},
		{"tampered ct", envelope, DisclosureWrap{Enc: v.Wrap.Enc, CT: flip(v.Wrap.CT)}, support, opts(nil), CodeUnwrapFailed},
		{"another log id", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) { o.Disclosure.LogID = otherUUID }), CodeUnwrapFailed},
		{"another disclosure id", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) { o.Disclosure.DisclosureID = otherUUID }), CodeUnwrapFailed},
		{"a later expiry", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) { o.Disclosure.ExpiresAt = "2027-06-01T00:00:00.000Z" }), CodeUnwrapFailed},
		{"another owner key that is a recipient", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) {
			o.Disclosure.OwnerKeyID = keys["org-a offline backup"].ID()
		}), CodeUnwrapFailed},
		{"an owner key that is not a recipient", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) {
			o.Disclosure.OwnerKeyID = keys["not a recipient"].ID()
		}), CodeOwnerKeyMismatch},
		{"another organization", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) {
			o.Disclosure.OrganizationID = "00000000-0000-4000-8000-00000000000b"
		}), CodeNotDisclosable},
		{"another archive ref", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) { o.Record = "msg_other" }), CodeWrongRecord},
		{"a different envelope", []byte(strings.Replace(v.Archive.Envelope, `"version":4`, `"version":4 `, 1)), v.Wrap, support, opts(nil), CodeEnvelopeMismatch},
		{"expired", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) {
			o.Now = time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
		}), CodeDisclosureExpired},
		{"an uppercase log id", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) {
			o.Disclosure.LogID = strings.ToUpper(o.Disclosure.LogID)
		}), CodeDisclosureMalformed},
		{"an expiry not in the one layout", envelope, v.Wrap, support, opts(func(o *DisclosedOptions) {
			o.Disclosure.ExpiresAt = "2027-01-01T00:00:00Z"
		}), CodeDisclosureMalformed},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if c.code == CodeEnvelopeMismatch {
				// The changed envelope must also fail the envelope hash, not
				// a later step.
				c.opts.Disclosure.EnvelopeSHA256 = v.Disclosure.EnvelopeSHA256
			}
			_, err := OpenDisclosed(c.envelope, c.wrap, c.key, c.opts)
			if got := codeOf(err); got != c.code {
				t.Fatalf("got %s, want %s", got, c.code)
			}
		})
	}
}

func TestOpenDisclosedRefusesTheMultiOrganizationArchive(t *testing.T) {
	// The two-organization archive vector, with a disclosure built around it:
	// refused before any key is used.
	all, keys, _ := loadVectors(t)
	d := Disclosure{
		OrganizationID: "00000000-0000-4000-8000-00000000000a",
		LogID:          "6c1e2f3a-0000-4000-8000-000000000001",
		DisclosureID:   "2d6f0b1e-0000-4000-8000-000000000002",
		EnvelopeSHA256: EnvelopeSHA256([]byte(all.Archive.Envelope)),
		OwnerKeyID:     keys["org-a laptop"].ID(),
		SupportKeyID:   keys["spellguard support (test)"].ID(),
		ExpiresAt:      "2027-01-01T00:00:00.000Z",
	}
	v, _ := loadDisclosureVector(t)
	_, err := OpenDisclosed([]byte(all.Archive.Envelope), v.Wrap, keys["spellguard support (test)"], DisclosedOptions{
		Record: all.Archive.Input.Record, Disclosure: d, Now: disclosureNow,
	})
	if got := codeOf(err); got != CodeNotDisclosable {
		t.Fatalf("got %s, want %s", got, CodeNotDisclosable)
	}
}

func freshSupportKey(t *testing.T) *PrivateKey {
	t.Helper()
	k, err := GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	return k
}

func TestDiscloseRoundTrip(t *testing.T) {
	v, keys := loadDisclosureVector(t)
	support := freshSupportKey(t)
	owner := keys["org-a laptop"]
	opts := Options{
		Kind: KindArchive, Record: v.Archive.Input.Record, Organization: v.Disclosure.OrganizationID,
		Trusted: []TrustedKey{TrustX25519(owner.ID()), TrustX25519(keys["org-a offline backup"].ID())},
	}
	d := Disclosure{
		OrganizationID: v.Disclosure.OrganizationID,
		LogID:          v.Disclosure.LogID,
		DisclosureID:   v.Disclosure.DisclosureID,
		SupportKeyID:   support.ID(),
		ExpiresAt:      v.Disclosure.ExpiresAt,
	}
	opened, done, wrap, err := Disclose([]byte(v.Archive.Envelope), []*PrivateKey{owner}, opts, support.PublicKey(), d)
	if err != nil {
		t.Fatalf("disclose: %v", err)
	}
	if string(opened.Plaintext) != v.Archive.Input.Plaintext {
		t.Fatal("Disclose must return the opened record for the owner to see")
	}
	if done.OwnerKeyID != owner.ID() || done.EnvelopeSHA256 != v.Disclosure.EnvelopeSHA256 {
		t.Fatalf("Disclose must fill the owner key and envelope hash: %+v", done)
	}
	back, err := OpenDisclosed([]byte(v.Archive.Envelope), *wrap, support, DisclosedOptions{
		Record: v.Archive.Input.Record, Disclosure: done, Now: disclosureNow,
	})
	if err != nil {
		t.Fatalf("support could not open the disclosure: %v", err)
	}
	if string(back.Plaintext) != v.Archive.Input.Plaintext {
		t.Fatal("the disclosed record differs")
	}
	// The wrap opens only for that support key.
	if _, err := OpenDisclosed([]byte(v.Archive.Envelope), *wrap, freshSupportKey(t), DisclosedOptions{
		Record: v.Archive.Input.Record, Disclosure: done, Now: disclosureNow,
	}); codeOf(err) != CodeNoMatchingKey {
		t.Fatalf("another support key: %s", codeOf(err))
	}
}

func TestDiscloseRefuses(t *testing.T) {
	all, keys, _ := loadVectors(t)
	v, _ := loadDisclosureVector(t)
	owner := keys["org-a laptop"]
	support := freshSupportKey(t)
	base := Disclosure{
		OrganizationID: v.Disclosure.OrganizationID, LogID: v.Disclosure.LogID,
		DisclosureID: v.Disclosure.DisclosureID, SupportKeyID: support.ID(), ExpiresAt: v.Disclosure.ExpiresAt,
	}
	trusted := []TrustedKey{TrustX25519(owner.ID()), TrustX25519(keys["org-a offline backup"].ID()), TrustX25519(keys["org-b laptop"].ID())}
	single := Options{Kind: KindArchive, Record: v.Archive.Input.Record, Organization: base.OrganizationID, Trusted: trusted}

	t.Run("a record sealed for two organizations", func(t *testing.T) {
		o := single
		o.Record = all.Archive.Input.Record
		_, _, _, err := Disclose([]byte(all.Archive.Envelope), []*PrivateKey{owner}, o, support.PublicKey(), base)
		if codeOf(err) != CodeNotDisclosable {
			t.Fatalf("got %s", codeOf(err))
		}
	})
	t.Run("a commitment-key object", func(t *testing.T) {
		o := single
		o.Kind = KindCommitmentKey
		_, _, _, err := Disclose([]byte(all.CommitmentKey.Envelope), []*PrivateKey{owner}, o, support.PublicKey(), base)
		if codeOf(err) != CodeNotDisclosable {
			t.Fatalf("got %s", codeOf(err))
		}
	})
	t.Run("a support key that doesn't match its id", func(t *testing.T) {
		d := base
		d.SupportKeyID = strings.Repeat("a", 64)
		_, _, _, err := Disclose([]byte(v.Archive.Envelope), []*PrivateKey{owner}, single, support.PublicKey(), d)
		if codeOf(err) != CodeBadSupportKey {
			t.Fatalf("got %s", codeOf(err))
		}
	})
	t.Run("a published support key", func(t *testing.T) {
		published := keys["spellguard support (test)"]
		d := base
		d.SupportKeyID = published.ID()
		_, _, _, err := Disclose([]byte(v.Archive.Envelope), []*PrivateKey{owner}, single, published.PublicKey(), d)
		if codeOf(err) != CodeBadSupportKey {
			t.Fatalf("got %s", codeOf(err))
		}
	})
	t.Run("a torsion-shifted support key", func(t *testing.T) {
		shifted, _ := hex.DecodeString("ecbe353ac1471dd791205be66e2df053a1b22a29e06fa795a5098561425d365b")
		d := base
		d.SupportKeyID = KeyID(shifted)
		_, _, _, err := Disclose([]byte(v.Archive.Envelope), []*PrivateKey{owner}, single, shifted, d)
		if codeOf(err) != CodeBadSupportKey {
			t.Fatalf("got %s", codeOf(err))
		}
	})
	t.Run("an untrusted recipient, as open refuses it", func(t *testing.T) {
		o := single
		o.Trusted = []TrustedKey{TrustX25519(owner.ID())}
		_, _, _, err := Disclose([]byte(v.Archive.Envelope), []*PrivateKey{owner}, o, support.PublicKey(), base)
		if codeOf(err) != CodeUntrustedRecipient {
			t.Fatalf("got %s", codeOf(err))
		}
	})
	t.Run("a disclosure for another organization", func(t *testing.T) {
		d := base
		d.OrganizationID = "00000000-0000-4000-8000-00000000000b"
		_, _, _, err := Disclose([]byte(v.Archive.Envelope), []*PrivateKey{owner}, single, support.PublicKey(), d)
		if codeOf(err) != CodeDisclosureMalformed {
			t.Fatalf("got %s", codeOf(err))
		}
	})
}

func TestDiscloseWithChecksAndOpenDisclosedRequireChecksRecordToMatchLogID(t *testing.T) {
	all := loadDisclosureVectors(t)
	vec, keys, meta := loadVectors(t)
	w := all.DisclosureWithChecks
	owner := keys["org-a laptop"]
	support := freshSupportKey(t)
	otherLogID := "6c1e2f3a-0000-4000-8000-000000000099"
	opts := Options{
		Kind: KindArchive, Record: w.Archive.Input.Record, Organization: w.Disclosure.OrganizationID,
		Trusted: trustOf(t, vec, meta, w.Archive),
	}

	t.Run("DiscloseWithChecks refuses checks for another log id even if its envelope matches checks.Record", func(t *testing.T) {
		d := Disclosure{
			OrganizationID: w.Disclosure.OrganizationID, LogID: otherLogID,
			DisclosureID: w.Disclosure.DisclosureID, SupportKeyID: support.ID(), ExpiresAt: w.Disclosure.ExpiresAt,
		}
		_, err := DiscloseWithChecks([]byte(w.Archive.Envelope), &ChecksObject{
			Envelope: []byte(w.Checks.Envelope), Record: w.Checks.Input.Record, EnvelopeSHA256: w.Checks.EnvelopeSHA256,
		}, []*PrivateKey{owner}, opts, support.PublicKey(), d)
		if codeOf(err) != CodeWrongRecord {
			t.Fatalf("got %s (%v), want %s", codeOf(err), err, CodeWrongRecord)
		}
	})

	t.Run("DiscloseWithChecks refuses empty checks.Record", func(t *testing.T) {
		d := Disclosure{
			OrganizationID: w.Disclosure.OrganizationID, LogID: w.Disclosure.LogID,
			DisclosureID: w.Disclosure.DisclosureID, SupportKeyID: support.ID(), ExpiresAt: w.Disclosure.ExpiresAt,
		}
		_, err := DiscloseWithChecks([]byte(w.Archive.Envelope), &ChecksObject{
			Envelope: []byte(w.Checks.Envelope), Record: "", EnvelopeSHA256: w.Checks.EnvelopeSHA256,
		}, []*PrivateKey{owner}, opts, support.PublicKey(), d)
		if codeOf(err) != CodeWrongRecord {
			t.Fatalf("got %s (%v), want %s", codeOf(err), err, CodeWrongRecord)
		}
	})

	t.Run("OpenDisclosed refuses checks whose Record differs from d.LogID", func(t *testing.T) {
		dOther := Disclosure{
			OrganizationID: w.Disclosure.OrganizationID, LogID: otherLogID,
			DisclosureID: w.Disclosure.DisclosureID, SupportKeyID: support.ID(), ExpiresAt: w.Disclosure.ExpiresAt,
		}
		_, done, wrap, err := Disclose([]byte(w.Archive.Envelope), []*PrivateKey{owner}, opts, support.PublicKey(), dOther)
		if err != nil {
			t.Fatal(err)
		}
		done.ChecksEnvelopeSHA256 = w.Checks.EnvelopeSHA256
		_, err = OpenDisclosed([]byte(w.Archive.Envelope), *wrap, support, DisclosedOptions{
			Record: w.Archive.Input.Record, Disclosure: done, Now: disclosureNow,
			Checks: &DisclosedChecks{Envelope: []byte(w.Checks.Envelope), Record: w.Checks.Input.Record, Wrap: w.ChecksWrap},
		})
		if codeOf(err) != CodeWrongRecord {
			t.Fatalf("got %s (%v), want %s", codeOf(err), err, CodeWrongRecord)
		}
	})

	t.Run("OpenDisclosed refuses empty checks.Record", func(t *testing.T) {
		_, err := OpenDisclosed([]byte(w.Archive.Envelope), w.Wrap, keys["spellguard support (test)"], DisclosedOptions{
			Record: w.Archive.Input.Record, Disclosure: w.Disclosure, Now: disclosureNow,
			Checks: &DisclosedChecks{Envelope: []byte(w.Checks.Envelope), Record: "", Wrap: w.ChecksWrap},
		})
		if codeOf(err) != CodeWrongRecord {
			t.Fatalf("got %s (%v), want %s", codeOf(err), err, CodeWrongRecord)
		}
	})
}

func TestIsPrimeOrderPublicKey(t *testing.T) {
	_, keys, _ := loadVectors(t)
	for name, k := range keys {
		if !IsPrimeOrderPublicKey(k.PublicKey()) {
			t.Fatalf("%s: an honest key was refused", name)
		}
	}
	for i := 0; i < 50; i++ {
		k, _ := GenerateKey()
		if !IsPrimeOrderPublicKey(k.PublicKey()) {
			t.Fatal("a generated key was refused")
		}
	}
	base := make([]byte, 32)
	base[0] = 9
	if !IsPrimeOrderPublicKey(base) {
		t.Fatal("the base point generates the subgroup")
	}
	refused := map[string]string{
		"torsion-shifted org-a laptop": "ecbe353ac1471dd791205be66e2df053a1b22a29e06fa795a5098561425d365b",
		"u = 0":                        strings.Repeat("00", 32),
		"u = 1":                        "01" + strings.Repeat("00", 31),
		"u = 2, on the twist":          "02" + strings.Repeat("00", 31),
		"u = p - 1":                    "ec" + strings.Repeat("ff", 30) + "7f",
		"order 8 (RFC 7748 list)":      "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800",
		"order 8, the other":           "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157",
		"high bit set":                 "09" + strings.Repeat("00", 30) + "80",
	}
	for name, h := range refused {
		raw, _ := hex.DecodeString(h)
		if IsPrimeOrderPublicKey(raw) {
			t.Fatalf("%s: accepted", name)
		}
	}
}

func TestNewDisclosureIDIsCanonical(t *testing.T) {
	for i := 0; i < 20; i++ {
		id, err := NewDisclosureID()
		if err != nil || !canonicalUUID.MatchString(id) {
			t.Fatalf("%q %v", id, err)
		}
	}
}
