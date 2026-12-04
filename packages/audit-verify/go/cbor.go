// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"encoding/binary"
	"errors"
	"math"
	"unicode/utf8"
)

// A strict CBOR (RFC 8949) reader for the two COSE_Sign1 objects an export
// can carry: a capsule's Producer Envelope and a CLL checkpoint. It accepts
// only definite lengths and preferred serialization (every integer, length
// and tag argument in its shortest form, every float in the shortest of the
// half, single and double forms that holds it exactly, and a NaN only in
// half precision), as the capsule draft's Producer Envelope wire profile
// requires. Map keys must be unique; their order is not checked here.

const maxCBORDepth = 16

// cborItem is one decoded CBOR data item.
type cborItem struct {
	major byte // the major type, 0 to 7
	// argument is an integer's magnitude (the value is -1 - argument for
	// major type 1), a tag's number, a simple value, or a float's bits.
	argument uint64
	float    bool       // major type 7: a float rather than a simple value
	content  []byte     // a byte or text string's contents
	items    []cborItem // an array's elements, or a tag's one content item
	pairs    []cborPair // a map's entries, in encoded order
	raw      []byte     // the item's exact encoding
}

type cborPair struct{ key, value cborItem }

// decodeCBOR reads exactly one CBOR data item, with nothing after it. A tag
// is accepted only as the outermost item.
func decodeCBOR(data []byte) (cborItem, error) {
	d := cborDecoder{data: data}
	item, err := d.item(0)
	if err != nil {
		return cborItem{}, err
	}
	if d.pos != len(data) {
		return cborItem{}, errors.New("bytes follow the CBOR item")
	}
	return item, nil
}

type cborDecoder struct {
	data []byte
	pos  int
}

func (d *cborDecoder) take(n uint64) ([]byte, error) {
	if n > uint64(len(d.data)-d.pos) {
		return nil, errors.New("the CBOR is truncated")
	}
	out := d.data[d.pos : d.pos+int(n)]
	d.pos += int(n)
	return out, nil
}

func (d *cborDecoder) item(depth int) (cborItem, error) {
	if depth > maxCBORDepth {
		return cborItem{}, errors.New("the CBOR is nested too deeply")
	}
	start := d.pos
	first, err := d.take(1)
	if err != nil {
		return cborItem{}, err
	}
	major, info := first[0]>>5, first[0]&31
	var argument uint64
	switch {
	case info < 24:
		argument = uint64(info)
	case info <= 27:
		raw, err := d.take(1 << (info - 24))
		if err != nil {
			return cborItem{}, err
		}
		for _, b := range raw {
			argument = argument<<8 | uint64(b)
		}
	case info == 31:
		return cborItem{}, errors.New("an indefinite-length CBOR item")
	default:
		return cborItem{}, errors.New("a reserved CBOR additional information value")
	}
	item := cborItem{major: major, argument: argument}
	if major == 7 {
		switch info {
		case 24:
			if argument < 32 {
				return cborItem{}, errors.New("a CBOR simple value below 32 in its two-byte form")
			}
		case 26:
			value := float64(math.Float32frombits(uint32(argument)))
			if math.IsNaN(value) || fitsHalf(value) {
				return cborItem{}, errors.New("a CBOR float not in its shortest form")
			}
		case 27:
			value := math.Float64frombits(argument)
			if math.IsNaN(value) || float64(float32(value)) == value {
				return cborItem{}, errors.New("a CBOR float not in its shortest form")
			}
		}
		item.float = info >= 25
		item.raw = d.data[start:d.pos]
		return item, nil
	}
	if info >= 24 && argument < [...]uint64{24, 1 << 8, 1 << 16, 1 << 32}[info-24] {
		return cborItem{}, errors.New("a CBOR argument not in its shortest form")
	}
	remaining := uint64(len(d.data) - d.pos)
	switch major {
	case 2, 3:
		if item.content, err = d.take(argument); err != nil {
			return cborItem{}, err
		}
		if major == 3 && !utf8.Valid(item.content) {
			return cborItem{}, errors.New("a CBOR text string that is not UTF-8")
		}
	case 4:
		// Every element takes at least one byte, so a count the rest of
		// the input cannot hold is refused before any allocation.
		if argument > remaining {
			return cborItem{}, errors.New("the CBOR is truncated")
		}
		item.items = make([]cborItem, 0, argument)
		for range argument {
			element, err := d.item(depth + 1)
			if err != nil {
				return cborItem{}, err
			}
			item.items = append(item.items, element)
		}
	case 5:
		if argument > remaining/2 {
			return cborItem{}, errors.New("the CBOR is truncated")
		}
		item.pairs = make([]cborPair, 0, argument)
		for range argument {
			key, err := d.item(depth + 1)
			if err != nil {
				return cborItem{}, err
			}
			for _, existing := range item.pairs {
				if cborEqual(existing.key, key) {
					return cborItem{}, errors.New("a CBOR map key appears twice")
				}
			}
			value, err := d.item(depth + 1)
			if err != nil {
				return cborItem{}, err
			}
			item.pairs = append(item.pairs, cborPair{key, value})
		}
	case 6:
		if depth > 0 {
			return cborItem{}, errors.New("a CBOR tag inside the outermost item")
		}
		content, err := d.item(depth + 1)
		if err != nil {
			return cborItem{}, err
		}
		item.items = []cborItem{content}
	}
	item.raw = d.data[start:d.pos]
	return item, nil
}

// fitsHalf reports whether a float is exactly an IEEE 754 half-precision
// value, so a wider encoding of it is not the shortest. NaN is the caller's.
func fitsHalf(value float64) bool {
	magnitude := math.Abs(value)
	if magnitude == 0 || math.IsInf(value, 0) {
		return true
	}
	if magnitude > 65504 {
		return false
	}
	if magnitude >= 0x1p-14 { // a normal half: 11 significant bits
		fraction, _ := math.Frexp(magnitude)
		scaled := math.Ldexp(fraction, 11)
		return scaled == math.Trunc(scaled)
	}
	scaled := magnitude * 0x1p24 // a subnormal half: a multiple of 2^-24
	return scaled == math.Trunc(scaled)
}

// cborEqual reports whether two items are the same CBOR value. Map entries
// compare in any order. Since every float is in its shortest form, a float's
// or simple value's encoding identifies it.
func cborEqual(a, b cborItem) bool {
	if a.major == 7 || b.major == 7 {
		return bytes.Equal(a.raw, b.raw)
	}
	if a.major != b.major || a.argument != b.argument ||
		!bytes.Equal(a.content, b.content) || len(a.items) != len(b.items) || len(a.pairs) != len(b.pairs) {
		return false
	}
	for i := range a.items {
		if !cborEqual(a.items[i], b.items[i]) {
			return false
		}
	}
	for _, entry := range a.pairs {
		matched := false
		for _, other := range b.pairs {
			if cborEqual(entry.key, other.key) && cborEqual(entry.value, other.value) {
				matched = true
				break
			}
		}
		if !matched {
			return false
		}
	}
	return true
}

// cborDeterministic reports whether every map in the item has its keys in
// the bytewise order of their encodings: with preferred serialization, which
// decodeCBOR already requires, that makes the encoding RFC 8949's
// deterministic one (section 4.2.1).
func cborDeterministic(item cborItem) bool {
	for i, entry := range item.pairs {
		if i > 0 && bytes.Compare(item.pairs[i-1].key.raw, entry.key.raw) >= 0 {
			return false
		}
		if !cborDeterministic(entry.key) || !cborDeterministic(entry.value) {
			return false
		}
	}
	for _, element := range item.items {
		if !cborDeterministic(element) {
			return false
		}
	}
	return true
}

func (i cborItem) isInt(want int64) bool {
	if want < 0 {
		return i.major == 1 && i.argument == uint64(-1-want)
	}
	return i.major == 0 && i.argument == uint64(want)
}

// safeUint returns a non-negative integer no greater than 2^53 − 1.
func (i cborItem) safeUint() (uint64, bool) {
	return i.argument, i.major == 0 && i.argument <= maxSafeInteger
}

func (i cborItem) text() (string, bool) {
	return string(i.content), i.major == 3
}

func (i cborItem) byteString() ([]byte, bool) {
	return i.content, i.major == 2
}

// cborAbsent is the major type of the item get returns for a missing key: no
// accessor accepts it, so a missing member never reads as the integer 0.
const cborAbsent = 0xff

// get returns the value under a map key.
func (i cborItem) get(key func(cborItem) bool) (cborItem, bool) {
	for _, entry := range i.pairs {
		if key(entry.key) {
			return entry.value, true
		}
	}
	return cborItem{major: cborAbsent}, false
}

func (i cborItem) intKey(label int64) (cborItem, bool) {
	return i.get(func(k cborItem) bool { return k.isInt(label) })
}

func (i cborItem) textKey(name string) (cborItem, bool) {
	return i.get(func(k cborItem) bool { return k.major == 3 && string(k.content) == name })
}

// appendCBORHead appends a definite-length head in its shortest form.
func appendCBORHead(out []byte, major byte, n uint64) []byte {
	m := major << 5
	switch {
	case n < 24:
		return append(out, m|byte(n))
	case n <= math.MaxUint8:
		return append(out, m|24, byte(n))
	case n <= math.MaxUint16:
		return binary.BigEndian.AppendUint16(append(out, m|25), uint16(n))
	case n <= math.MaxUint32:
		return binary.BigEndian.AppendUint32(append(out, m|26), uint32(n))
	}
	return binary.BigEndian.AppendUint64(append(out, m|27), n)
}

// coseSign1ToBeSigned is the RFC 9052 Sig_structure a COSE_Sign1 signature
// covers, with an empty external AAD: the array of "Signature1", the
// protected header's bytes, an empty byte string, and the payload.
func coseSign1ToBeSigned(protected, payload []byte) []byte {
	out := []byte{0x84}
	out = appendCBORHead(out, 3, uint64(len("Signature1")))
	out = append(out, "Signature1"...)
	out = appendCBORHead(out, 2, uint64(len(protected)))
	out = append(out, protected...)
	out = append(out, 0x40)
	out = appendCBORHead(out, 2, uint64(len(payload)))
	return append(out, payload...)
}

// coseSign1 is a tagged COSE_Sign1 object's four parts.
type coseSign1 struct {
	protectedBytes []byte   // the protected header's encoded bytes
	protected      cborItem // the protected header map
	unprotected    cborItem
	payload        []byte
	signature      []byte
}

// decodeCOSESign1 reads a tagged COSE_Sign1 (tag 18) whose protected header
// is a map with integer labels, whose unprotected header is a map, and whose
// payload and signature are byte strings.
func decodeCOSESign1(data []byte) (coseSign1, error) {
	top, err := decodeCBOR(data)
	if err != nil {
		return coseSign1{}, err
	}
	if top.major != 6 || top.argument != 18 {
		return coseSign1{}, errors.New("it is not a COSE_Sign1 object (CBOR tag 18)")
	}
	content := top.items[0]
	if content.major != 4 || len(content.items) != 4 {
		return coseSign1{}, errors.New("a COSE_Sign1 object must be an array of four items")
	}
	protectedBytes, ok := content.items[0].byteString()
	if !ok || len(protectedBytes) == 0 {
		return coseSign1{}, errors.New("its protected header is not a non-empty byte string")
	}
	protected, err := decodeCBOR(protectedBytes)
	if err != nil {
		return coseSign1{}, errors.New("its protected header: " + err.Error())
	}
	if protected.major != 5 {
		return coseSign1{}, errors.New("its protected header is not a map")
	}
	for _, entry := range protected.pairs {
		if entry.key.major > 1 {
			return coseSign1{}, errors.New("its protected header has a label that is not an integer")
		}
	}
	unprotected := content.items[1]
	if unprotected.major != 5 {
		return coseSign1{}, errors.New("its unprotected header is not a map")
	}
	payload, ok := content.items[2].byteString()
	if !ok {
		return coseSign1{}, errors.New("its payload is not a byte string")
	}
	signature, ok := content.items[3].byteString()
	if !ok {
		return coseSign1{}, errors.New("its signature is not a byte string")
	}
	return coseSign1{protectedBytes: protectedBytes, protected: protected, unprotected: unprotected, payload: payload, signature: signature}, nil
}
