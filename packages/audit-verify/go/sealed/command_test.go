// SPDX-License-Identifier: Apache-2.0

package sealed

import (
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"testing"
	"time"
)

// The test binary doubles as the unwrap command: with SEALED_UNWRAP_HELPER
// set it reads the wrap on standard input and answers as the mode says.
func TestMain(m *testing.M) {
	if mode := os.Getenv("SEALED_UNWRAP_HELPER"); mode != "" {
		os.Exit(unwrapHelper(mode))
	}
	os.Exit(m.Run())
}

func unwrapHelper(mode string) int {
	wrap, _ := io.ReadAll(os.Stdin)
	switch mode {
	case "decrypt":
		if len(os.Args) != 2 || os.Args[1] != os.Getenv("SEALED_UNWRAP_ARN") {
			fmt.Fprintf(os.Stderr, "unexpected arguments %q\n", os.Args[1:])
			return 4
		}
		der, _ := base64.StdEncoding.DecodeString(os.Getenv("SEALED_UNWRAP_KEY"))
		key, err := x509.ParsePKCS8PrivateKey(der)
		if err != nil {
			return 5
		}
		pt, err := rsa.DecryptOAEP(sha256.New(), nil, key.(*rsa.PrivateKey), wrap, nil)
		if err != nil {
			fmt.Fprintln(os.Stderr, "decrypt failed")
			return 6
		}
		_, _ = os.Stdout.Write(pt)
		return 0
	case "short":
		_, _ = os.Stdout.Write(make([]byte, 63))
		return 0
	case "long":
		_, _ = os.Stdout.Write(make([]byte, 65))
		return 0
	case "fail":
		fmt.Fprintln(os.Stderr, "AccessDeniedException: not the reader role")
		return 3
	case "hang":
		time.Sleep(20 * time.Second)
		return 0
	}
	return 9
}

func helperUnwrapper(t *testing.T, mode string, timeout time.Duration) CommandUnwrapper {
	t.Helper()
	t.Setenv("SEALED_UNWRAP_HELPER", mode)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return CommandUnwrapper{Program: exe, Timeout: timeout}
}

func TestCommandUnwrapperOpensTheKMSVector(t *testing.T) {
	v, _, meta := loadVectors(t)
	rk, _ := vectorRSA(t, v, "org-a aws kms key")
	t.Setenv("SEALED_UNWRAP_ARN", rk.KeyARN)
	t.Setenv("SEALED_UNWRAP_KEY", rk.PrivateKeyPKCS8)
	u := helperUnwrapper(t, "decrypt", 0)
	opened, err := Open([]byte(v.KMS.Envelope), nil, Options{
		Kind: KindArchive, Record: v.KMS.Input.Record, Organization: rk.Org,
		Trusted: trustOf(t, v, meta, v.KMS),
		KMS:     []KMSKey{{KID: rk.KID, KeyARN: rk.KeyARN, Unwrapper: u}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if string(opened.Plaintext) != v.KMS.Input.Plaintext {
		t.Fatal("plaintext differs")
	}
}

// The checker's --unwrap-command with two --trust-key ID=ARN keys: the
// program is refused for the first ARN (here it holds only the second key),
// and the record opens through the second, whichever was named first.
func TestCommandUnwrapperFallsThroughToTheNextTrustedKey(t *testing.T) {
	v, _, meta := loadVectors(t)
	f := v.KMSFallthrough.Case
	first, _ := vectorRSA(t, v, "org-a aws kms key")
	second, _ := vectorRSA(t, v, "org-a aws kms key 2")
	t.Setenv("SEALED_UNWRAP_ARN", second.KeyARN)
	t.Setenv("SEALED_UNWRAP_KEY", second.PrivateKeyPKCS8)
	u := helperUnwrapper(t, "decrypt", 0)
	opened, err := Open([]byte(f.Envelope), nil, Options{
		Kind: KindArchive, Record: f.Input.Record, Organization: first.Org,
		Trusted: trustOf(t, v, meta, f),
		KMS: []KMSKey{
			{KID: first.KID, KeyARN: first.KeyARN, Unwrapper: u},
			{KID: second.KID, KeyARN: second.KeyARN, Unwrapper: u},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if opened.KeyID != second.KID || string(opened.Plaintext) != f.Input.Plaintext {
		t.Fatalf("opened with %s", opened.KeyID)
	}
}

// A program that exits 0 with the wrong number of bytes answered wrongly:
// final, the next key isn't tried. One that fails (exit non-zero) couldn't
// use its key: the next is (TestCommandUnwrapperFallsThroughToTheNextTrustedKey).
func TestCommandUnwrapperWrongLengthIsFinal(t *testing.T) {
	v, _, meta := loadVectors(t)
	f := v.KMSFallthrough.Case
	first, _ := vectorRSA(t, v, "org-a aws kms key")
	second, secondPriv := vectorRSA(t, v, "org-a aws kms key 2")
	_, err := Open([]byte(f.Envelope), nil, Options{
		Kind: KindArchive, Record: f.Input.Record, Organization: first.Org,
		Trusted: trustOf(t, v, meta, f),
		KMS: []KMSKey{
			{KID: first.KID, KeyARN: first.KeyARN, Unwrapper: helperUnwrapper(t, "short", 0)},
			{KID: second.KID, KeyARN: second.KeyARN, Unwrapper: LocalRSAUnwrapper(secondPriv, second.KeyARN)},
		},
	})
	if codeOfErr(err) != CodeUnwrapFailed || !errors.Is(err, ErrWrongAnswer) {
		t.Fatalf("got %v", err)
	}
}

func TestCommandUnwrapperIsStrict(t *testing.T) {
	wrap := make([]byte, KMSWrapLen)
	for _, c := range []struct {
		mode, want string
		timeout    time.Duration
	}{
		{"short", "printed 63 bytes", 0},
		{"long", "printed 65 bytes", 0},
		{"fail", "AccessDeniedException", 0},
		{"hang", "did not finish within", 300 * time.Millisecond},
	} {
		t.Run(c.mode, func(t *testing.T) {
			start := time.Now()
			_, err := helperUnwrapper(t, c.mode, c.timeout).Unwrap("arn:aws:kms:us-east-1:111122223333:key/x", wrap)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("got %v, want %q", err, c.want)
			}
			if time.Since(start) > 10*time.Second {
				t.Fatal("the timeout did not stop the command")
			}
		})
	}
	if _, err := (CommandUnwrapper{Program: "/nonexistent/unwrap"}).Unwrap("arn", wrap); err == nil {
		t.Fatal("a missing program unwrapped")
	}
}
