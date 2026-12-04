// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestVendoredVectorChecksums checks that every vendored conformance vector
// is byte for byte what its source repository holds. A formatter run over
// testdata would otherwise rewrite them unnoticed: the vectors' JSON would
// still parse the same, but they would no longer be Action State Group's.
func TestVendoredVectorChecksums(t *testing.T) {
	trees := []struct {
		dir    string
		unlist []string // files of ours in the tree, not in its sums
	}{
		{filepath.Join(aacVectors, "capsule"), nil},
		{filepath.Join(aacVectors, "producer-envelope"), nil},
		{filepath.Join(aacVectors, "json-nesting"), nil},
		{cllVectors, []string{"README.md"}},
	}
	for _, tree := range trees {
		sums, err := os.ReadFile(filepath.Join(tree.dir, "SHA256SUMS"))
		if err != nil {
			t.Fatal(err)
		}
		listed := map[string]bool{"SHA256SUMS": true}
		for _, name := range tree.unlist {
			listed[name] = true
		}
		lines := bufio.NewScanner(bytes.NewReader(sums))
		for lines.Scan() {
			want, name, ok := strings.Cut(lines.Text(), "  ")
			if !ok {
				t.Fatalf("%s: malformed line %q", tree.dir, lines.Text())
			}
			data, err := os.ReadFile(filepath.Join(tree.dir, name))
			if err != nil {
				t.Fatal(err)
			}
			if sum := sha256.Sum256(data); hex.EncodeToString(sum[:]) != want {
				t.Errorf("%s: %s is not the vendored file (was it reformatted?)", tree.dir, name)
			}
			listed[name] = true
		}
		err = filepath.WalkDir(tree.dir, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			name, _ := filepath.Rel(tree.dir, path)
			if !listed[filepath.ToSlash(name)] {
				t.Errorf("%s: %s is in no SHA256SUMS", tree.dir, name)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}
