// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"math/bits"
)

// The Merkle Mountain Range a Checkpointed Local Log (CLL) keeps over its
// entries, as @action-state-group/cll builds it (the datatrails merklelog
// MMR, with position-committed interior nodes):
//
//	leaf   = SHA-256(0x00 || value)
//	parent = SHA-256(be64(position + 1) || left || right)
//	root   = the peaks folded from the right: SHA-256(right || left)
//
// Nodes are numbered from 0 in post order, so a parent's position is the
// node count when it is added. An MMR's "size" is its node count. Its peaks
// are listed left (tallest) to right, and the root of no peaks is 32 zero
// bytes.

// maxMMRSize bounds the sizes a consistency proof may name, as the CLL
// verifiers do, so no walk runs long on an attacker's size.
const maxMMRSize = 1 << 50

// cllMMR is an MMR built by appending 32-byte values. It keeps only its
// peaks, which is all its size, peaks and root need.
type cllMMR struct {
	size  uint64
	peaks []mmrPeak
}

type mmrPeak struct {
	hash   [32]byte
	height int
}

func mmrLeafHash(value []byte) [32]byte {
	return sha256.Sum256(append([]byte{0}, value...))
}

// mmrParentHash hashes an interior node at the 0-based position.
func mmrParentHash(position uint64, left, right []byte) [32]byte {
	h := sha256.New()
	_ = binary.Write(h, binary.BigEndian, position+1)
	h.Write(left)
	h.Write(right)
	var out [32]byte
	h.Sum(out[:0])
	return out
}

// mmrRootFromPeaks folds the peaks, left to right, into the MMR's root.
func mmrRootFromPeaks(peaks [][]byte) [32]byte {
	var root [32]byte
	if len(peaks) == 0 {
		return root
	}
	copy(root[:], peaks[len(peaks)-1])
	for i := len(peaks) - 2; i >= 0; i-- {
		root = sha256.Sum256(append(root[:], peaks[i]...))
	}
	return root
}

// append adds one entry, a 32-byte value, as a new leaf.
func (m *cllMMR) append(value [32]byte) {
	node := mmrPeak{hash: mmrLeafHash(value[:])}
	m.size++
	for len(m.peaks) > 0 && m.peaks[len(m.peaks)-1].height == node.height {
		left := m.peaks[len(m.peaks)-1]
		m.peaks = m.peaks[:len(m.peaks)-1]
		node = mmrPeak{hash: mmrParentHash(m.size, left.hash[:], node.hash[:]), height: node.height + 1}
		m.size++
	}
	m.peaks = append(m.peaks, node)
}

func (m *cllMMR) peakHashes() [][]byte {
	out := make([][]byte, len(m.peaks))
	for i, peak := range m.peaks {
		out[i] = append([]byte(nil), peak.hash[:]...)
	}
	return out
}

func (m *cllMMR) root() [32]byte {
	return mmrRootFromPeaks(m.peakHashes())
}

// mmrNodeCount is the node count of an MMR of n leaves: 2n − popcount(n).
func mmrNodeCount(leaves uint64) uint64 {
	return 2*leaves - uint64(bits.OnesCount64(leaves))
}

// mmrLeafCount returns the number of leaves of an MMR of size nodes, or
// false when no MMR has that size.
func mmrLeafCount(size uint64) (uint64, bool) {
	if size > maxSafeInteger {
		return 0, false
	}
	lo, hi := uint64(0), size+1
	for lo <= hi {
		n := lo + (hi-lo)/2
		switch count := mmrNodeCount(n); {
		case count == size:
			return n, true
		case count < size:
			lo = n + 1
		case n == 0:
			return 0, false
		default:
			hi = n - 1
		}
	}
	return 0, false
}

// mmrHeightAt is the height (0 for a leaf) of the node at a 0-based position.
func mmrHeightAt(position uint64) int {
	p := position + 1
	h := 0
	for (uint64(1)<<(h+1))-1 < p {
		h++
	}
	for h > 0 {
		if p == (uint64(1)<<(h+1))-1 {
			return h
		}
		if leftSize := (uint64(1) << h) - 1; p > leftSize {
			p -= leftSize
		}
		h--
	}
	return 0
}

// mmrPeakPositions are the positions of the peaks, left to right, of an MMR
// of size nodes. A size no MMR has yields the peaks of its largest complete
// prefix, so a caller's count check fails.
func mmrPeakPositions(size uint64) []uint64 {
	var out []uint64
	remaining, offset, previous := size, uint64(0), 64
	for remaining > 0 {
		h := 0
		for (uint64(1)<<(h+2))-1 <= remaining {
			h++
		}
		if h >= previous {
			break
		}
		mountain := (uint64(1) << (h + 1)) - 1
		offset += mountain
		out = append(out, offset-1)
		remaining -= mountain
		previous = h
	}
	return out
}

// mmrContainingPeak is the index of the peak whose mountain holds a
// position, or −1.
func mmrContainingPeak(position uint64, peaks []uint64) int {
	for i, peak := range peaks {
		mountain := (uint64(1) << (mmrHeightAt(peak) + 1)) - 1
		if position <= peak && position+mountain > peak {
			return i
		}
	}
	return -1
}

// mmrStep is one step up a path: whether the node walked from is the right
// child, and the parent's position.
type mmrStep struct {
	fromRight bool
	parent    uint64
}

// mmrPath is the bottom-up path from the node at target to the mountain top
// at top, of the given height, excluding the top.
func mmrPath(top uint64, height int, target uint64) []mmrStep {
	var steps []mmrStep
	for height > 0 && top != target {
		left := top - (uint64(1) << height)
		if target <= left {
			steps = append(steps, mmrStep{fromRight: false, parent: top})
			top = left
		} else {
			steps = append(steps, mmrStep{fromRight: true, parent: top})
			top--
		}
		height--
	}
	for i, j := 0, len(steps)-1; i < j; i, j = i+1, j-1 {
		steps[i], steps[j] = steps[j], steps[i]
	}
	return steps
}

// mmrConsistencyProof shows that the MMR of oldSize nodes is a prefix of the
// one of newSize: for each old peak, the path up to the new peak above it.
type mmrConsistencyProof struct {
	oldSize, newSize uint64
	oldPeaks         [][]byte
	witness          [][][]byte
	newPeaks         [][]byte
}

// verifyMMRConsistency checks a consistency proof between two roots as the
// CLL verifiers do. Like them, it refuses an empty old MMR: a log's first
// checkpoint carries no proof.
func verifyMMRConsistency(oldRoot, newRoot [32]byte, proof mmrConsistencyProof) bool {
	oldLeaves, okOld := mmrLeafCount(proof.oldSize)
	_, okNew := mmrLeafCount(proof.newSize)
	if !okOld || oldLeaves == 0 || !okNew || proof.oldSize > proof.newSize || proof.newSize >= maxMMRSize ||
		len(proof.witness) != len(proof.oldPeaks) || !all32(proof.oldPeaks) || !all32(proof.newPeaks) {
		return false
	}
	if mmrRootFromPeaks(proof.oldPeaks) != oldRoot || mmrRootFromPeaks(proof.newPeaks) != newRoot {
		return false
	}
	oldPositions, newPositions := mmrPeakPositions(proof.oldSize), mmrPeakPositions(proof.newSize)
	if len(proof.oldPeaks) != len(oldPositions) || len(proof.newPeaks) != len(newPositions) {
		return false
	}
	for j, oldPosition := range oldPositions {
		c := mmrContainingPeak(oldPosition, newPositions)
		if c < 0 {
			return false
		}
		steps := mmrPath(newPositions[c], mmrHeightAt(newPositions[c]), oldPosition)
		if len(steps) != len(proof.witness[j]) {
			return false
		}
		node := [32]byte(proof.oldPeaks[j])
		for k, step := range steps {
			sibling := proof.witness[j][k]
			if len(sibling) != 32 {
				return false
			}
			if step.fromRight {
				node = mmrParentHash(step.parent, sibling, node[:])
			} else {
				node = mmrParentHash(step.parent, node[:], sibling)
			}
		}
		if !bytes.Equal(node[:], proof.newPeaks[c]) {
			return false
		}
	}
	return true
}

func all32(hashes [][]byte) bool {
	for _, h := range hashes {
		if len(h) != 32 {
			return false
		}
	}
	return true
}
