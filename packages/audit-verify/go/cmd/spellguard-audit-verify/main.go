// SPDX-License-Identifier: Apache-2.0

// Command spellguard-audit-verify checks a Spellguard audit export against its
// checkpoints in S3 Object Lock, on your own machine. See SPEC.md.
//
//	spellguard-audit-verify [--allow-bucket NAME]... [--state FILE | --no-state] [--json] BUNDLE_DIR
//	spellguard-audit-verify --session ID [--key FILE]... [--trust-key ID[=KMS_KEY_ARN]]... [--unwrap-command PROGRAM] [--show-content] [...] BUNDLE_DIR
//
// With --session it replays that session (SPEC.md, "Replaying a session"),
// and with --key it opens each sealed archived message with the
// organization's keys and checks its keyed commitment against the signed
// message_hash ("Replaying sealed archives"). Keys never leave this machine.
// A record sealed to an AWS KMS key opens through --unwrap-command: for each
// such key named with --trust-key ID=ARN, the program gets the key ARN as
// its argument and the wrap on standard input, and prints the 64-byte
// plaintext ("Sealed archives").
//
// Exit status: 0 when verification (or the replay) passes, 1 when it fails,
// 2 when it could not run.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	auditverify "github.com/spellguard/audit-verify"

	"github.com/spellguard/audit-verify/sealed"
)

type bucketList []string

func (b *bucketList) String() string { return strings.Join(*b, ",") }

func (b *bucketList) Set(v string) error {
	if v == "" {
		return errors.New("bucket name is empty")
	}
	*b = append(*b, v)
	return nil
}

type stringList []string

func (l *stringList) String() string { return strings.Join(*l, ",") }

func (l *stringList) Set(v string) error {
	if v == "" {
		return errors.New("value is empty")
	}
	*l = append(*l, v)
	return nil
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("spellguard-audit-verify", flag.ContinueOnError)
	flags.SetOutput(stderr)
	var buckets bucketList
	flags.Var(&buckets, "allow-bucket", "also allow this checkpoint bucket (repeatable); "+auditverify.ProductionBucket+" is always allowed")
	statePath := flags.String("state", "", "file that keeps the checkpoints you have verified (default: your config directory)")
	noState := flags.Bool("no-state", false, "do not read or save verified checkpoints")
	asJSON := flags.Bool("json", false, "print the report as JSON")
	session := flags.String("session", "", "replay this session (correlation id) instead of only verifying")
	var keyFiles, trustKeys stringList
	flags.Var(&keyFiles, "key", "with --session: a private key file (PKCS #8 PEM X25519, or 64 hex) to open sealed archives with (repeatable)")
	flags.Var(&trustKeys, "trust-key", "with --session: also accept sealed records sealed to this key: a key file's id, or an AWS KMS key as ID=KEY_ARN (repeatable)")
	unwrapCommand := flags.String("unwrap-command", "", "with --session: open records sealed to the AWS KMS keys named with --trust-key ID=KEY_ARN by running this program (key ARN as its argument, the wrap on standard input, the 64-byte plaintext on standard output)")
	showContent := flags.Bool("show-content", false, "with --session and --key or --unwrap-command: put each opened sealed message in the report")
	flags.Usage = func() {
		fmt.Fprintln(stderr, "usage: spellguard-audit-verify [--allow-bucket NAME]... [--state FILE | --no-state] [--json] [--session ID [--key FILE]... [--trust-key ID[=KMS_KEY_ARN]]... [--unwrap-command PROGRAM] [--show-content]] BUNDLE_DIR")
		flags.PrintDefaults()
	}
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if flags.NArg() != 1 {
		flags.Usage()
		return 2
	}
	if *noState && *statePath != "" {
		fmt.Fprintln(stderr, "spellguard-audit-verify: --state and --no-state cannot be used together")
		return 2
	}
	if *session == "" && (len(keyFiles) > 0 || len(trustKeys) > 0 || *showContent || *unwrapCommand != "") {
		fmt.Fprintln(stderr, "spellguard-audit-verify: --key, --trust-key, --unwrap-command and --show-content need --session")
		return 2
	}
	if len(keyFiles) == 0 && *unwrapCommand == "" && (len(trustKeys) > 0 || *showContent) {
		fmt.Fprintln(stderr, "spellguard-audit-verify: --trust-key and --show-content open sealed archives, which needs --key or --unwrap-command")
		return 2
	}
	trusted := make([]sealed.TrustedKey, 0, len(trustKeys))
	kmsTrusted := 0
	for _, arg := range trustKeys {
		t, ok := parseTrustKey(arg)
		if !ok {
			fmt.Fprintf(stderr, "spellguard-audit-verify: --trust-key %q is neither a key id (64 hex characters) nor ID=KEY_ARN with a full AWS KMS key ARN\n", arg)
			return 2
		}
		if t.Type == sealed.TypeAWSKMSRSA {
			kmsTrusted++
		}
		trusted = append(trusted, t)
	}
	if *unwrapCommand != "" && kmsTrusted == 0 {
		fmt.Fprintln(stderr, "spellguard-audit-verify: --unwrap-command opens records sealed to AWS KMS keys, named with --trust-key ID=KEY_ARN; none was given")
		return 2
	}

	bundle, err := auditverify.LoadBundle(flags.Arg(0))
	if err != nil {
		fmt.Fprintf(stderr, "spellguard-audit-verify: %s\n", auditverify.Inert(err.Error()))
		return 2
	}
	opts := auditverify.Options{
		AllowedBuckets: append([]string{auditverify.ProductionBucket}, buckets...),
		Now:            time.Now(),
	}
	if !*noState {
		path := *statePath
		if path == "" {
			if path, err = auditverify.DefaultStatePath(); err != nil {
				fmt.Fprintf(stderr, "spellguard-audit-verify: no place to keep verified checkpoints (%s); pass --state FILE or --no-state\n", auditverify.Inert(err.Error()))
				return 2
			}
		}
		opts.State = auditverify.FileState(path)
	}

	if *session != "" {
		for _, path := range keyFiles {
			data, err := os.ReadFile(path)
			if err != nil {
				fmt.Fprintf(stderr, "spellguard-audit-verify: %s\n", auditverify.Inert(err.Error()))
				return 2
			}
			key, err := sealed.ParsePrivateKey(data)
			if err != nil {
				fmt.Fprintf(stderr, "spellguard-audit-verify: %s: %s\n", auditverify.Inert(path), auditverify.Inert(err.Error()))
				return 2
			}
			opts.SealKeys = append(opts.SealKeys, key)
		}
		opts.SealTrusted = trusted
		if *unwrapCommand != "" {
			opts.SealUnwrapper = sealed.CommandUnwrapper{Program: *unwrapCommand}
		}
		opts.ShowSealedContent = *showContent
		replay, err := auditverify.Replay(context.Background(), bundle, *session, opts)
		if err != nil {
			fmt.Fprintf(stderr, "spellguard-audit-verify: %s\n", auditverify.Inert(err.Error()))
			return 2
		}
		if code := writeReport(stdout, stderr, *asJSON, replay, replay.WriteText); code != 0 {
			return code
		}
		if !replay.OK {
			return 1
		}
		return 0
	}

	report, err := auditverify.Verify(context.Background(), bundle, opts)
	if err != nil {
		fmt.Fprintf(stderr, "spellguard-audit-verify: %s\n", auditverify.Inert(err.Error()))
		return 2
	}
	if code := writeReport(stdout, stderr, *asJSON, report, report.WriteText); code != 0 {
		return code
	}
	if !report.OK {
		return 1
	}
	return 0
}

// parseTrustKey reads a --trust-key value: a key file's id, or an AWS KMS
// key as ID=KEY_ARN, trusted only together with that ARN.
func parseTrustKey(arg string) (sealed.TrustedKey, bool) {
	id, arn, kms := strings.Cut(strings.TrimSpace(arg), "=")
	id = strings.ToLower(id)
	if !isKeyID(id) {
		return sealed.TrustedKey{}, false
	}
	if !kms {
		return sealed.TrustX25519(id), true
	}
	if !sealed.IsKMSKeyARN(arn) {
		return sealed.TrustedKey{}, false
	}
	return sealed.TrustedKey{KID: id, Type: sealed.TypeAWSKMSRSA, KeyARN: arn}, true
}

func isKeyID(s string) bool {
	if len(s) != 64 {
		return false
	}
	for _, c := range s {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func writeReport(stdout, stderr io.Writer, asJSON bool, report any, text func(io.Writer) error) int {
	if asJSON {
		enc := json.NewEncoder(stdout)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", "  ")
		if err := enc.Encode(report); err != nil {
			fmt.Fprintf(stderr, "spellguard-audit-verify: %s\n", auditverify.Inert(err.Error()))
			return 2
		}
		return 0
	}
	if err := text(stdout); err != nil {
		fmt.Fprintf(stderr, "spellguard-audit-verify: %s\n", auditverify.Inert(err.Error()))
		return 2
	}
	return 0
}
