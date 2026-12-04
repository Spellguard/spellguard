// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"context"
	"encoding/hex"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

var (
	cllFile    = regexp.MustCompile(`^(\d{12})\.cbor$`)
	cllSegment = regexp.MustCompile(`^(\d{12})$`)
)

// checkCLLCheckpoints is SPEC.md step 3b: it lists and reads the stream's CLL
// checkpoints, verifies each under the trusted CLL checkpoint key, and
// compares each with the MMR rebuilt from the records checkpoints read in
// step 3. CLL problems have codes of their own, never a JSON object's. It
// returns an error only when a CLL listing page cannot be fetched or parsed.
func checkCLLCheckpoints(ctx context.Context, client *http.Client, m *Manifest, key *trustedKey, read map[int64]*readCheckpoint, maxManifest int64, findings *findingSet, concurrency int) (*CLLReport, error) {
	c := m.CLL
	report := &CLLReport{LogID: c.LogID}
	invalid := func(message string, seq *int64) { findings.add(CodeCLLCheckpointInvalid, message, seq, "") }

	// List the CLL prefix, as the stream is listed.
	pages, byKey, err := listAll(ctx, client, c.Listing, "CLL listing page", m.URLsExpireAt)
	if err != nil {
		return nil, err
	}
	for page, listing := range pages {
		last := page == len(pages)-1
		nextStart := ""
		if !last {
			nextStart = objectKey(c.Prefix, int64(page+1)*ListPageSeqs, ".cbor")
		}
		if pageCutOff(listing, last, nextStart) {
			invalid(fmt.Sprintf("CLL listing page %d was cut off, so some CLL checkpoints were not seen.", page+1), nil)
		}
	}
	listedSeqs := map[int64]*listed{}
	for _, objectKey := range sortedKeys(byKey) {
		s := byKey[objectKey]
		var seq int64
		if strings.HasPrefix(objectKey, c.Prefix) {
			if match := cllFile.FindStringSubmatch(objectKey[len(c.Prefix):]); match != nil {
				seq, _ = strconv.ParseInt(match[1], 10, 64)
			}
		}
		if seq < 1 {
			invalid(fmt.Sprintf("The CLL folder holds an object that is not a CLL checkpoint: %s.", objectKey), nil)
			continue
		}
		if len(s.markers) > 0 {
			invalid(fmt.Sprintf("CLL checkpoint %d has a delete marker on top of it.", seq), ptr(seq))
		}
		if len(s.versions) > 1 {
			invalid(fmt.Sprintf("CLL checkpoint %d has %d versions; it is written once.", seq, len(s.versions)), ptr(seq))
		}
		if oldest := oldestVersion(s.versions); oldest != nil {
			listedSeqs[seq] = oldest
		}
	}

	urlBySeq := map[int64]string{}
	for _, entry := range c.Checkpoints {
		urlBySeq[entry.Seq] = entry.URL
		if listedSeqs[entry.Seq] == nil {
			findings.add(CodeCLLCheckpointMissing, fmt.Sprintf("CLL checkpoint %d is not in the bucket.", entry.Seq), ptr(entry.Seq), "")
		}
	}
	listedOrder := make([]int64, 0, len(listedSeqs))
	for seq := range listedSeqs {
		listedOrder = append(listedOrder, seq)
	}
	sort.Slice(listedOrder, func(i, j int) bool { return listedOrder[i] < listedOrder[j] })
	var toRead []int64
	for _, seq := range listedOrder {
		if seq > maxManifest {
			continue // newer than the export
		}
		if _, ok := urlBySeq[seq]; ok {
			toRead = append(toRead, seq)
		} else {
			invalid(fmt.Sprintf("CLL checkpoint %d is in the bucket, but the export has no link to read it.", seq), ptr(seq))
		}
	}

	responses := fetchAll(ctx, client, toRead, func(seq int64) string { return urlBySeq[seq] }, concurrency)
	type segmentCheckpoint struct {
		*cllCheckpoint
		segment int64 // the seq of the segment's first records checkpoint
	}
	valid := map[int64]segmentCheckpoint{}
	isRecords := func(seq int64) bool {
		return read[seq] != nil && read[seq].parsed != nil && read[seq].parsed.Kind == "records"
	}
	for _, seq := range toRead {
		out := responses[seq]
		switch {
		case out.err != nil:
			invalid(fmt.Sprintf("CLL checkpoint %d could not be read (%s).", seq, out.err.Error()), ptr(seq))
			continue
		case out.resp.status != http.StatusOK:
			invalid(fmt.Sprintf("CLL checkpoint %d could not be read (HTTP %d).", seq, out.resp.status), ptr(seq))
			continue
		}
		resp := out.resp
		if resp.header.Get("x-amz-version-id") != listedSeqs[seq].versionID {
			invalid(fmt.Sprintf("CLL checkpoint %d was read as a version other than its original.", seq), ptr(seq))
			continue
		}
		if _, ok := parseTime(resp.header.Get("x-amz-object-lock-retain-until-date")); resp.header.Get("x-amz-object-lock-mode") != "COMPLIANCE" || !ok {
			invalid(fmt.Sprintf("CLL checkpoint %d has no compliance lock.", seq), ptr(seq))
			continue
		}
		checkpoint, err := verifyCLLCheckpoint(resp.body)
		if err != nil {
			invalid(fmt.Sprintf("CLL checkpoint %d is not valid: %s.", seq, err.Error()), ptr(seq))
			continue
		}
		var first int64
		if strings.HasPrefix(checkpoint.logID, c.LogID) {
			if match := cllSegment.FindStringSubmatch(checkpoint.logID[len(c.LogID):]); match != nil {
				first, _ = strconv.ParseInt(match[1], 10, 64)
			}
		}
		switch {
		case first < 1 || first > seq || !isRecords(first):
			invalid(fmt.Sprintf("CLL checkpoint %d is for log %q, not a segment of this stream beginning at one of its records checkpoints.", seq, checkpoint.logID), ptr(seq))
		case key == nil:
			invalid(fmt.Sprintf("CLL checkpoint %d cannot be authenticated: the CLL checkpoint key is not trusted.", seq), ptr(seq))
		case !bytes.Equal(checkpoint.publicKey, key.publicKey):
			invalid(fmt.Sprintf("CLL checkpoint %d is signed with a key other than the CLL checkpoint key.", seq), ptr(seq))
		case !isRecords(seq):
			invalid(fmt.Sprintf("CLL checkpoint %d does not cover a records checkpoint %d.", seq, seq), ptr(seq))
		default:
			valid[seq] = segmentCheckpoint{checkpoint, first}
		}
	}

	// The records checkpoints, in seq order, as far as they could all be read.
	var recordsSeqs []int64
	for seq := int64(1); seq <= maxManifest; seq++ {
		cp := read[seq]
		if cp == nil || cp.parsed == nil {
			break
		}
		if cp.parsed.Kind == "records" {
			recordsSeqs = append(recordsSeqs, seq)
		}
	}
	var readThrough int64
	if n := len(recordsSeqs); n > 0 {
		readThrough = recordsSeqs[n-1]
	}
	mismatch := func(seq int64, why string) {
		findings.add(CodeCLLRootMismatch, fmt.Sprintf("CLL checkpoint %d %s.", seq, why), ptr(seq), "")
	}

	// Each segment's MMR, rebuilt from its records checkpoints, compared at
	// each of its checkpoints. A segment with a checkpoint past the records
	// that could be read is not compared.
	type logState struct {
		size uint64
		root string
	}
	segments := map[int64][]int64{}
	for seq, checkpoint := range valid {
		segments[checkpoint.segment] = append(segments[checkpoint.segment], seq)
	}
	states := map[int64]logState{}
	for first, seqs := range segments {
		last := slices.Max(seqs)
		if last > readThrough {
			continue
		}
		var mmr cllMMR
		for _, seq := range recordsSeqs {
			if seq < first || seq > last {
				continue
			}
			for _, leaf := range read[seq].parsed.Records {
				var value [32]byte
				_, _ = hex.Decode(value[:], []byte(leaf.SHA256))
				mmr.append(value)
			}
			if _, ok := valid[seq]; ok {
				root := mmr.root()
				states[seq] = logState{size: mmr.size, root: hex.EncodeToString(root[:])}
			}
		}
	}

	// The segments follow one another with no leaf left out.
	nextRecords := func(after int64) int64 {
		for _, seq := range recordsSeqs {
			if seq > after {
				return seq
			}
		}
		return 0
	}
	var firstRecords int64
	if len(recordsSeqs) > 0 {
		firstRecords = recordsSeqs[0]
	}
	var previousSeq int64
	var previous *segmentCheckpoint
	unknown := false // the checkpoint before could not be read or failed its checks
	for _, seq := range listedOrder {
		if seq > maxManifest {
			continue
		}
		checkpoint, ok := valid[seq]
		if !ok {
			unknown = true
			continue
		}
		state, compared := states[seq]
		switch {
		case compared && (checkpoint.size != state.size || checkpoint.root != state.root):
			mismatch(seq, fmt.Sprintf("commits to MMR size %d and root %s, but the records of its segment through %d give size %d and root %s",
				checkpoint.size, checkpoint.root, seq, state.size, state.root))
		case unknown || seq > readThrough:
		case previous == nil || previous.segment != checkpoint.segment:
			expected, before := firstRecords, "the first records checkpoint is"
			if previous != nil {
				expected = nextRecords(previousSeq)
				before = fmt.Sprintf("the CLL checkpoint before it ends at %d, so the next segment begins at", previousSeq)
			}
			if checkpoint.segment != expected {
				mismatch(seq, fmt.Sprintf("begins a segment at %d, but %s %d: records between them are in no log", checkpoint.segment, before, expected))
			} else if checkpoint.previousSize != 0 {
				mismatch(seq, "begins a segment but names a previous checkpoint")
			}
		case checkpoint.previousSize != previous.size || checkpoint.previousRoot != previous.root:
			mismatch(seq, fmt.Sprintf("does not follow CLL checkpoint %d in its segment", previousSeq))
		}
		previousSeq, previous, unknown = seq, &checkpoint, false
	}

	// records objects above the highest CLL checkpoint have none yet.
	var highest int64
	for seq := range listedSeqs {
		if seq <= maxManifest && seq > highest {
			highest = seq
		}
	}
	var pending []int64
	for _, seq := range recordsSeqs {
		if seq > highest {
			pending = append(pending, seq)
		}
	}
	if len(pending) > 0 {
		findings.add(CodeCLLPending, fmt.Sprintf("%d records %s no CLL checkpoint yet (from %d); Spellguard writes them in order.",
			len(pending), plural(len(pending), "checkpoint has", "checkpoints have"), pending[0]), ptr(pending[0]), "")
	}

	report.Count = len(valid)
	var last int64
	for seq := range valid {
		last = max(last, seq)
	}
	if last > 0 {
		checkpoint := valid[last]
		size := strconv.FormatUint(checkpoint.size, 10)
		root := checkpoint.root
		report.LastSeq, report.MMRSize, report.Root = ptr(last), &size, &root
	}
	return report, nil
}
