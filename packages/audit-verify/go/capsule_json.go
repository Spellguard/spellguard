// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strconv"
	"unicode/utf16"
	"unicode/utf8"
)

// The JSON rules of the capsule draft (draft-mih-scitt-agent-action-capsule,
// "Conventions and Definitions"), as Action State Group's reference readers
// apply them: a capsule is UTF-8 JSON whose numbers are integers within
// ±(2^53−1), nested at most 128 levels deep, with no member name twice in an
// object. Its capsule_id is the SHA-256 of the RFC 8785 (JCS) text of the
// capsule without capsule_id.

const (
	maxJSONDepth   = 128
	maxSafeInteger = 1<<53 - 1
)

// capsuleError says why a capsule cannot be read or its capsule ID
// recomputed. code names the rule the way the draft's reference verifiers
// name their findings, so the conformance tests can compare them.
type capsuleError struct {
	code   string
	detail string
}

func (e *capsuleError) Error() string { return e.detail }

func jsonMalformed(format string, args ...any) error {
	return &capsuleError{code: "json_malformed", detail: fmt.Sprintf(format, args...)}
}

// readStrictJSON reads one JSON text under the capsule draft's rules. It
// returns nil, a bool, a string, an int64, a []any or a map[string]any. It
// refuses invalid UTF-8, an escaped lone surrogate, a member name repeated
// in one object, a number with a fraction or exponent, an integer outside
// ±(2^53−1), nesting deeper than 128 levels, and anything after the value.
func readStrictJSON(data []byte) (any, error) {
	if !utf8.Valid(data) {
		return nil, jsonMalformed("it is not valid UTF-8")
	}
	r := jsonReader{data: data}
	value, err := r.value(0)
	if err != nil {
		return nil, err
	}
	r.space()
	if r.pos != len(r.data) {
		return nil, jsonMalformed("unexpected data after the JSON value at byte %d", r.pos)
	}
	return value, nil
}

type jsonReader struct {
	data []byte
	pos  int
}

// peek returns the next byte, or 0 at the end.
func (r *jsonReader) peek() byte {
	if r.pos < len(r.data) {
		return r.data[r.pos]
	}
	return 0
}

func (r *jsonReader) space() {
	for r.pos < len(r.data) {
		switch r.data[r.pos] {
		case ' ', '\t', '\n', '\r':
			r.pos++
		default:
			return
		}
	}
}

// value reads one value enclosed by depth objects and arrays.
func (r *jsonReader) value(depth int) (any, error) {
	r.space()
	switch c := r.peek(); {
	case c == '{' || c == '[':
		if depth >= maxJSONDepth {
			return nil, &capsuleError{code: "json_too_deep", detail: fmt.Sprintf("it is nested more than %d levels deep", maxJSONDepth)}
		}
		if c == '{' {
			return r.object(depth)
		}
		return r.array(depth)
	case c == '"':
		return r.string()
	case c == 't':
		return r.literal("true", true)
	case c == 'f':
		return r.literal("false", false)
	case c == 'n':
		return r.literal("null", nil)
	case c == '-' || c >= '0' && c <= '9':
		return r.number()
	}
	return nil, jsonMalformed("a JSON value was expected at byte %d", r.pos)
}

func (r *jsonReader) literal(word string, value any) (any, error) {
	if len(r.data)-r.pos < len(word) || string(r.data[r.pos:r.pos+len(word)]) != word {
		return nil, jsonMalformed("a JSON value was expected at byte %d", r.pos)
	}
	r.pos += len(word)
	return value, nil
}

func (r *jsonReader) object(depth int) (any, error) {
	r.pos++
	members := map[string]any{}
	r.space()
	if r.peek() == '}' {
		r.pos++
		return members, nil
	}
	for {
		r.space()
		if r.peek() != '"' {
			return nil, jsonMalformed("a member name was expected at byte %d", r.pos)
		}
		at := r.pos
		name, err := r.string()
		if err != nil {
			return nil, err
		}
		if _, seen := members[name]; seen {
			return nil, &capsuleError{code: "json_duplicate_member", detail: fmt.Sprintf("the member name %q appears twice in one object (byte %d)", name, at)}
		}
		r.space()
		if r.peek() != ':' {
			return nil, jsonMalformed("':' was expected at byte %d", r.pos)
		}
		r.pos++
		value, err := r.value(depth + 1)
		if err != nil {
			return nil, err
		}
		members[name] = value
		r.space()
		switch r.peek() {
		case ',':
			r.pos++
		case '}':
			r.pos++
			return members, nil
		default:
			return nil, jsonMalformed("',' or '}' was expected at byte %d", r.pos)
		}
	}
}

func (r *jsonReader) array(depth int) (any, error) {
	r.pos++
	items := []any{}
	r.space()
	if r.peek() == ']' {
		r.pos++
		return items, nil
	}
	for {
		value, err := r.value(depth + 1)
		if err != nil {
			return nil, err
		}
		items = append(items, value)
		r.space()
		switch r.peek() {
		case ',':
			r.pos++
		case ']':
			r.pos++
			return items, nil
		default:
			return nil, jsonMalformed("',' or ']' was expected at byte %d", r.pos)
		}
	}
}

// string reads a string, the reader at its opening quote.
func (r *jsonReader) string() (string, error) {
	start := r.pos
	r.pos++
	var out []byte
	for {
		if r.pos >= len(r.data) {
			return "", jsonMalformed("the string at byte %d is not terminated", start)
		}
		c := r.data[r.pos]
		switch {
		case c == '"':
			r.pos++
			return string(out), nil
		case c < 0x20:
			return "", jsonMalformed("a control character is not escaped at byte %d", r.pos)
		case c == '\\':
			var err error
			if out, err = r.escape(out); err != nil {
				return "", err
			}
		default:
			out = append(out, c)
			r.pos++
		}
	}
}

// escape appends the character an escape sequence stands for, the reader at
// its backslash.
func (r *jsonReader) escape(out []byte) ([]byte, error) {
	at := r.pos
	r.pos++
	c := r.peek()
	r.pos++
	switch c {
	case '"', '\\', '/':
		return append(out, c), nil
	case 'b':
		return append(out, '\b'), nil
	case 'f':
		return append(out, '\f'), nil
	case 'n':
		return append(out, '\n'), nil
	case 'r':
		return append(out, '\r'), nil
	case 't':
		return append(out, '\t'), nil
	case 'u':
		unit, ok := r.hex4()
		if !ok {
			return nil, jsonMalformed("an invalid \\u escape at byte %d", at)
		}
		switch {
		case unit >= 0xdc00 && unit <= 0xdfff:
			return nil, jsonMalformed("an unpaired surrogate escape at byte %d", at)
		case unit >= 0xd800 && unit <= 0xdbff:
			if r.peek() != '\\' || r.pos+1 >= len(r.data) || r.data[r.pos+1] != 'u' {
				return nil, jsonMalformed("an unpaired surrogate escape at byte %d", at)
			}
			r.pos += 2
			low, ok := r.hex4()
			if !ok || low < 0xdc00 || low > 0xdfff {
				return nil, jsonMalformed("an unpaired surrogate escape at byte %d", at)
			}
			return utf8.AppendRune(out, utf16.DecodeRune(rune(unit), rune(low))), nil
		}
		return utf8.AppendRune(out, rune(unit)), nil
	}
	return nil, jsonMalformed("an invalid escape at byte %d", at)
}

func (r *jsonReader) hex4() (uint64, bool) {
	if len(r.data)-r.pos < 4 {
		return 0, false
	}
	unit, err := strconv.ParseUint(string(r.data[r.pos:r.pos+4]), 16, 16)
	if err != nil {
		return 0, false
	}
	r.pos += 4
	return unit, true
}

func (r *jsonReader) digits() int {
	n := 0
	for c := r.peek(); c >= '0' && c <= '9'; c = r.peek() {
		r.pos++
		n++
	}
	return n
}

func (r *jsonReader) number() (any, error) {
	start := r.pos
	if r.peek() == '-' {
		r.pos++
	}
	switch c := r.peek(); {
	case c == '0':
		r.pos++
	case c >= '1' && c <= '9':
		r.digits()
	default:
		return nil, jsonMalformed("a number was expected at byte %d", start)
	}
	end := r.pos
	float := false
	if r.peek() == '.' {
		r.pos++
		if r.digits() == 0 {
			return nil, jsonMalformed("a number was expected at byte %d", start)
		}
		float = true
	}
	if c := r.peek(); c == 'e' || c == 'E' {
		r.pos++
		if c := r.peek(); c == '+' || c == '-' {
			r.pos++
		}
		if r.digits() == 0 {
			return nil, jsonMalformed("a number was expected at byte %d", start)
		}
		float = true
	}
	if float {
		return nil, &capsuleError{code: "float_in_digest_field", detail: fmt.Sprintf("the number %s at byte %d is not an integer; the capsule draft forbids floating-point values", r.data[start:r.pos], start)}
	}
	text := string(r.data[start:end])
	magnitude := text
	if magnitude[0] == '-' {
		magnitude = magnitude[1:]
	}
	n, err := strconv.ParseUint(magnitude, 10, 64)
	if err != nil || n > maxSafeInteger {
		return nil, &capsuleError{code: "unsafe_integer_in_digest_field", detail: fmt.Sprintf("the integer %s at byte %d is beyond 2^53 - 1 in magnitude; the capsule draft requires a decimal string", text, start)}
	}
	if text[0] == '-' {
		return -int64(n), nil
	}
	return int64(n), nil
}

// appendJCS appends the RFC 8785 JSON Canonicalization Scheme text of a value
// read by readStrictJSON: members sorted by the UTF-16 code units of their
// names, strings escaped as ECMAScript's JSON.stringify escapes them, and
// integers in decimal (so -0 is written 0).
func appendJCS(out []byte, value any) ([]byte, error) {
	switch v := value.(type) {
	case nil:
		return append(out, "null"...), nil
	case bool:
		return strconv.AppendBool(out, v), nil
	case int64:
		if v > maxSafeInteger || v < -maxSafeInteger {
			return nil, &capsuleError{code: "unsafe_integer_in_digest_field", detail: "an integer is beyond 2^53 - 1 in magnitude"}
		}
		return strconv.AppendInt(out, v, 10), nil
	case string:
		return appendJCSString(out, v), nil
	case []any:
		out = append(out, '[')
		for i, item := range v {
			if i > 0 {
				out = append(out, ',')
			}
			var err error
			if out, err = appendJCS(out, item); err != nil {
				return nil, err
			}
		}
		return append(out, ']'), nil
	case map[string]any:
		type member struct {
			name  string
			units []uint16
		}
		members := make([]member, 0, len(v))
		for name := range v {
			members = append(members, member{name, utf16.Encode([]rune(name))})
		}
		slices.SortFunc(members, func(a, b member) int { return slices.Compare(a.units, b.units) })
		out = append(out, '{')
		for i, m := range members {
			if i > 0 {
				out = append(out, ',')
			}
			out = appendJCSString(out, m.name)
			out = append(out, ':')
			var err error
			if out, err = appendJCS(out, v[m.name]); err != nil {
				return nil, err
			}
		}
		return append(out, '}'), nil
	}
	return nil, fmt.Errorf("a %T has no RFC 8785 form", value)
}

func appendJCSString(out []byte, s string) []byte {
	const hexDigits = "0123456789abcdef"
	out = append(out, '"')
	for i := 0; i < len(s); i++ {
		switch c := s[i]; c {
		case '"', '\\':
			out = append(out, '\\', c)
		case '\b':
			out = append(out, '\\', 'b')
		case '\t':
			out = append(out, '\\', 't')
		case '\n':
			out = append(out, '\\', 'n')
		case '\f':
			out = append(out, '\\', 'f')
		case '\r':
			out = append(out, '\\', 'r')
		default:
			if c < 0x20 {
				out = append(out, '\\', 'u', '0', '0', hexDigits[c>>4], hexDigits[c&15])
			} else {
				out = append(out, c)
			}
		}
	}
	return append(out, '"')
}

// capsuleLocalOnlyMembers are the members the draft's capsule_id never
// covers: capsule_id itself, and the Producer Envelope bookkeeping a local
// composite representation may carry beside a capsule.
var capsuleLocalOnlyMembers = []string{"capsule_id", "signature", "key_id"}

// capsuleIDPreimage returns the JCS text whose SHA-256 is the capsule's
// capsule_id: the capsule without capsule_id, signature and key_id. As the
// draft requires, it fails closed unless format_version is "4" and
// canonicalization_id is "jcs".
func capsuleIDPreimage(capsule map[string]any) ([]byte, error) {
	if version, _ := capsule["format_version"].(string); version != "4" {
		return nil, &capsuleError{code: "unsupported_format_version", detail: "its format_version is not \"4\""}
	}
	declared, present := capsule["canonicalization_id"]
	if !present {
		return nil, &capsuleError{code: "canonicalization_id_missing", detail: "it has no canonicalization_id"}
	}
	algorithm, ok := declared.(string)
	if !ok {
		return nil, &capsuleError{code: "canonicalization_id_not_string", detail: "its canonicalization_id is not a string"}
	}
	if algorithm != "jcs" {
		return nil, &capsuleError{code: "canonicalization_profile_mismatch", detail: fmt.Sprintf("its canonicalization_id is %q, not \"jcs\"", algorithm)}
	}
	committed := make(map[string]any, len(capsule))
	for name, value := range capsule {
		if !slices.Contains(capsuleLocalOnlyMembers, name) {
			committed[name] = value
		}
	}
	return appendJCS(nil, committed)
}

// readCapsule reads a capsule's text under the draft's JSON rules and
// recomputes its capsule ID (64 lowercase hex characters). The carried
// capsule_id is not compared: the caller does that.
func readCapsule(text []byte) (map[string]any, string, error) {
	value, err := readStrictJSON(text)
	if err != nil {
		return nil, "", err
	}
	capsule, ok := value.(map[string]any)
	if !ok {
		return nil, "", &capsuleError{code: "not_an_object", detail: "it is not a JSON object"}
	}
	preimage, err := capsuleIDPreimage(capsule)
	if err != nil {
		return nil, "", err
	}
	sum := sha256.Sum256(preimage)
	return capsule, hex.EncodeToString(sum[:]), nil
}
