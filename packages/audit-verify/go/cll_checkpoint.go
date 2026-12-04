// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"encoding/hex"
	"errors"
	"fmt"
	"math/bits"
	"regexp"
	"strconv"
	"time"
)

// A CLL checkpoint (draft-mih-scitt-checkpointed-local-log): a tagged
// COSE_Sign1, content type application/cll-checkpoint+cbor, signed with
// strict Ed25519 by the key in its kid. Its protected header is exactly {1:
// -8, 3: content type, 4: the raw 32-byte public key, 15: CWT claims {1: the
// log id, 2: the subject}}; its payload is a map, in RFC 8949 deterministic
// encoding, of the claims below. verifyCLLCheckpoint makes the checks
// @action-state-group/cll's verifyCheckpoint makes and returns what its
// checkpointMetadata returns.

const (
	cllCheckpointContentType = "application/cll-checkpoint+cbor"
	maxCLLCheckpointBytes    = 64 << 10
)

var (
	cllIdentifierPattern = regexp.MustCompile(`^[A-Za-z0-9._:/-]{1,191}$`)
	cllTimePattern       = regexp.MustCompile(`^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|[+-](\d\d):(\d\d))$`)
	cllClaimNames        = map[string]bool{
		"kind": true, "log_size": true, "commitment": true, "prev_size": true,
		"prev_commitment": true, "issued_at": true, "cadence": true, "consistency_proof": true,
	}
)

// cllCheckpoint is what a verified CLL checkpoint states.
type cllCheckpoint struct {
	logID         string
	size          uint64 // the MMR size: its node count
	peaks         [][]byte
	root          string // lowercase hex
	previousSize  uint64
	previousPeaks [][]byte
	previousRoot  string // lowercase hex; empty when previousSize is 0
	publicKey     []byte // the raw 32-byte Ed25519 key in the kid
	keyID         string // CLL's key id: the public key in lowercase hex
	timestamp     string // issued_at, as written
	cadence       uint64 // 0 when absent
}

// verifyCLLCheckpoint verifies a CLL checkpoint's bytes under its own key,
// including the consistency proof it carries from its previous checkpoint,
// and returns what it states. Which key may sign for which log is the
// caller's decision.
func verifyCLLCheckpoint(data []byte) (*cllCheckpoint, error) {
	if len(data) < 2 || len(data) > maxCLLCheckpointBytes || data[0] != 0xd2 {
		return nil, errors.New("it is not a COSE_Sign1 checkpoint of a valid size")
	}
	sign1, err := decodeCOSESign1(data)
	if err != nil {
		return nil, err
	}
	if len(sign1.unprotected.pairs) != 0 {
		return nil, errors.New("its unprotected header is not empty")
	}
	h := sign1.protected
	alg, _ := h.intKey(1)
	contentType, _ := h.intKey(3)
	kid, _ := h.intKey(4)
	cwt, _ := h.intKey(15)
	publicKey, kidOK := kid.byteString()
	if len(h.pairs) != 4 || !alg.isInt(-8) || contentType.major != 3 || string(contentType.content) != cllCheckpointContentType ||
		!kidOK || len(publicKey) != 32 || cwt.major != 5 || len(cwt.pairs) != 2 {
		return nil, errors.New("its protected header is not alg EdDSA, the checkpoint content type, a 32-byte kid and two CWT claims")
	}
	issuer, _ := cwt.intKey(1)
	subject, _ := cwt.intKey(2)
	logID, issuerOK := issuer.text()
	sub, subjectOK := subject.text()
	if !issuerOK || !subjectOK {
		return nil, errors.New("its CWT issuer or subject is not a string")
	}
	if !cllIdentifierPattern.MatchString(logID) {
		return nil, errors.New("its log id is not 1 to 191 characters of A-Z, a-z, 0-9 and ._:/-")
	}

	claims, err := decodeCBOR(sign1.payload)
	if err != nil {
		return nil, errors.New("its claims: " + err.Error())
	}
	if claims.major != 5 || !cborDeterministic(claims) {
		return nil, errors.New("its claims are not a map in deterministic encoding")
	}
	if len(claims.pairs) < 6 || len(claims.pairs) > 8 {
		return nil, errors.New("its claims do not have 6 to 8 members")
	}
	for _, entry := range claims.pairs {
		if name, ok := entry.key.text(); !ok || !cllClaimNames[name] {
			return nil, errors.New("its claims have a member CLL does not define")
		}
	}
	if kind, _ := claims.textKey("kind"); kind.major != 3 || string(kind.content) != "cll-checkpoint" {
		return nil, errors.New("its kind is not cll-checkpoint")
	}
	logSizeItem, _ := claims.textKey("log_size")
	previousSizeItem, _ := claims.textKey("prev_size")
	issuedAtItem, _ := claims.textKey("issued_at")
	size, sizeOK := logSizeItem.safeUint()
	previousSize, previousOK := previousSizeItem.safeUint()
	issuedAt, issuedOK := issuedAtItem.text()
	if !sizeOK || size < 1 || !previousOK || previousSize >= size {
		return nil, errors.New("its log_size and prev_size are not integers with 0 <= prev_size < log_size")
	}
	if !issuedOK || !isCLLTimestamp(issuedAt) {
		return nil, errors.New("its issued_at is not an RFC 3339 time")
	}
	if sub != logID && sub != logID+"#"+strconv.FormatUint(size, 10) {
		return nil, errors.New("its CWT subject is not its log id")
	}
	commitment, _ := claims.textKey("commitment")
	peaks, ok := decodeCLLPeaks(commitment)
	if !ok {
		return nil, errors.New("its commitment is not a list of 32-byte peaks")
	}
	leaves, ok := mmrLeafCount(size)
	if !ok || len(peaks) != bits.OnesCount64(leaves) {
		return nil, fmt.Errorf("its commitment does not hold the peaks of an MMR of size %d", size)
	}

	previousCommitment, _ := claims.textKey("prev_commitment")
	previousBytes, ok := previousCommitment.byteString()
	if !ok {
		return nil, errors.New("its prev_commitment is not a byte string")
	}
	proofItem, hasProof := claims.textKey("consistency_proof")
	var previousPeaks [][]byte
	if previousSize == 0 {
		if len(previousBytes) != 0 || hasProof {
			return nil, errors.New("a first checkpoint has a previous commitment or a consistency proof")
		}
	} else {
		if previousPeaks, ok = decodeCLLPeaks(previousCommitment); !ok {
			return nil, errors.New("its prev_commitment is not a list of 32-byte peaks")
		}
		proof, ok := decodeCLLConsistencyProof(proofItem)
		if !hasProof || !ok || proof.oldSize != previousSize || proof.newSize != size ||
			!equalPeaks(proof.oldPeaks, previousPeaks) || !equalPeaks(proof.newPeaks, peaks) ||
			!verifyMMRConsistency(mmrRootFromPeaks(previousPeaks), mmrRootFromPeaks(peaks), proof) {
			return nil, errors.New("its consistency proof from the previous checkpoint does not verify")
		}
	}
	var cadence uint64
	if item, present := claims.textKey("cadence"); present {
		if cadence, ok = item.safeUint(); !ok || cadence < 1 {
			return nil, errors.New("its cadence is not a positive integer")
		}
	}

	if !verifyEd25519Strict(publicKey, coseSign1ToBeSigned(sign1.protectedBytes, sign1.payload), sign1.signature) {
		return nil, errors.New("its signature does not verify under its kid")
	}
	root := mmrRootFromPeaks(peaks)
	checkpoint := &cllCheckpoint{
		logID: logID, size: size, peaks: peaks, root: hex.EncodeToString(root[:]),
		previousSize: previousSize, previousPeaks: previousPeaks,
		publicKey: append([]byte(nil), publicKey...), keyID: hex.EncodeToString(publicKey),
		timestamp: issuedAt, cadence: cadence,
	}
	if previousSize > 0 {
		previousRoot := mmrRootFromPeaks(previousPeaks)
		checkpoint.previousRoot = hex.EncodeToString(previousRoot[:])
	}
	return checkpoint, nil
}

// decodeCLLPeaks reads a commitment: a byte string holding a CBOR array of
// 32-byte peak hashes, tallest first.
func decodeCLLPeaks(item cborItem) ([][]byte, bool) {
	encoded, ok := item.byteString()
	if !ok {
		return nil, false
	}
	list, err := decodeCBOR(encoded)
	if err != nil {
		return nil, false
	}
	return peakList(list)
}

func peakList(list cborItem) ([][]byte, bool) {
	if list.major != 4 {
		return nil, false
	}
	peaks := make([][]byte, 0, len(list.items))
	for _, element := range list.items {
		peak, ok := element.byteString()
		if !ok || len(peak) != 32 {
			return nil, false
		}
		peaks = append(peaks, append([]byte(nil), peak...))
	}
	return peaks, true
}

// decodeCLLConsistencyProof reads a checkpoint's consistency_proof: a map of
// exactly size_a, size_b, old_peaks, witness and new_peaks.
func decodeCLLConsistencyProof(item cborItem) (mmrConsistencyProof, bool) {
	if item.major != 5 || len(item.pairs) != 5 {
		return mmrConsistencyProof{}, false
	}
	sizeA, _ := item.textKey("size_a")
	sizeB, _ := item.textKey("size_b")
	oldPeaksItem, _ := item.textKey("old_peaks")
	witnessItem, _ := item.textKey("witness")
	newPeaksItem, _ := item.textKey("new_peaks")
	oldSize, okA := sizeA.safeUint()
	newSize, okB := sizeB.safeUint()
	oldPeaks, okOld := peakList(oldPeaksItem)
	newPeaks, okNew := peakList(newPeaksItem)
	if !okA || !okB || !okOld || !okNew || witnessItem.major != 4 {
		return mmrConsistencyProof{}, false
	}
	witness := make([][][]byte, 0, len(witnessItem.items))
	for _, path := range witnessItem.items {
		hashes, ok := peakList(path)
		if !ok {
			return mmrConsistencyProof{}, false
		}
		witness = append(witness, hashes)
	}
	return mmrConsistencyProof{oldSize: oldSize, newSize: newSize, oldPeaks: oldPeaks, witness: witness, newPeaks: newPeaks}, true
}

func equalPeaks(a, b [][]byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if string(a[i]) != string(b[i]) {
			return false
		}
	}
	return true
}

// isCLLTimestamp reports whether a checkpoint's issued_at is RFC 3339 text
// as the CLL verifiers read it: a real calendar date, hours to 23, minutes
// and seconds to 59 (no leap second), any fraction, and Z or an offset of at
// most 23:59.
func isCLLTimestamp(s string) bool {
	m := cllTimePattern.FindStringSubmatch(s)
	if m == nil {
		return false
	}
	n := func(i int) int { v, _ := strconv.Atoi(m[i]); return v }
	year, month, day := n(1), n(2), n(3)
	if month < 1 || month > 12 || day < 1 || day > daysIn(year, month) || n(4) > 23 || n(5) > 59 || n(6) > 59 {
		return false
	}
	return m[7] == "" || n(7) <= 23 && n(8) <= 59
}

func daysIn(year, month int) int {
	if month == 2 && year%4 == 0 && (year%100 != 0 || year%400 == 0) {
		return 29
	}
	return time.Date(2001, time.Month(month)+1, 0, 0, 0, 0, 0, time.UTC).Day()
}
