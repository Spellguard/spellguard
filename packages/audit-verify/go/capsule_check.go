// SPDX-License-Identifier: Apache-2.0

package auditverify

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
)

// Agent Action Capsules (SPEC.md, "Agent Action Capsules", and the capsule
// table in "5. Check the records"). The capsule itself is read and its
// envelope verified by capsule_json.go and capsule_envelope.go, which are
// held to the capsule draft's conformance vectors; this file adds what is
// Spellguard's: the profile of the capsule (exactly SPEC.md's members, with
// their fixed values) and the values it must state.

const (
	capsuleSpecVersion    = "draft-mih-scitt-agent-action-capsule-05"
	auditRecordMember     = "ai.spellguard.audit_record"
	policyCheckConstraint = "ai.spellguard.policy_check"
	// managementVerifierID is the verifier_id of every record Spellguard's
	// control plane writes.
	managementVerifierID = "management-worker"
)

// humanApprovalDecisions is the decision each human approval event states
// (SPEC.md, "Human approval capsules"). No other event type is a person's
// decision.
var humanApprovalDecisions = map[string]string{
	"hitl.accepted": "accept",
	"hitl.rejected": "reject",
}

// personEventPrefix starts the event types of a person's decision, which no
// Management statement uses.
const personEventPrefix = "hitl."

// humanDisposition is the disposition SPEC.md gives a person's decision.
func humanDisposition(decision string) map[string]any {
	return map[string]any{"approver": "human", "decision": decision, "human_disposed": true}
}

// capsuleSigner says who states a capsule, and so whose key must sign it:
// Management for a record Management wrote (verifier_id management-worker in
// its audit record), a Verifier for every other. A person's decision is always
// Management's (SPEC.md, "Management capsules").
func capsuleSigner(capsule map[string]any) string {
	if record, ok := capsule[auditRecordMember].(map[string]any); ok && record["verifier_id"] == managementVerifierID {
		return "management"
	}
	return "verifier"
}

// statesPersonsDecision says whether a capsule states a person's decision
// (approver human).
func statesPersonsDecision(capsule map[string]any) bool {
	disposition, ok := capsule["disposition"].(map[string]any)
	return ok && disposition["approver"] == "human"
}

// managementStatementMember is the metadata member whose SHA-256 a Management
// capsule's message_hash commits to: the approval statement for a person's
// decision, the statement for every other record Management wrote.
func managementStatementMember(capsule map[string]any) string {
	if statesPersonsDecision(capsule) {
		return "approval_statement"
	}
	return "statement"
}

// capsuleMembers are a Spellguard capsule's members, sorted.
var capsuleMembers = func() []string {
	members := []string{
		"spec_version", "format_version", "canonicalization_id", "capsule_id", "action_id",
		"action_type", "operator", "developer", "timestamp", "disposition", "assurance",
		"constraints", auditRecordMember,
	}
	sort.Strings(members)
	return members
}()

// auditRecordFields are the audit record's fields in order, with their JSON
// kinds: "n" the number 1, "s" a string, "s?" a string or null, "a" the
// policy checks.
var auditRecordFields = []struct{ name, kind string }{
	{"format", "n"}, {"id", "s"}, {"agent_id", "s"}, {"direction", "s"},
	{"sender_id", "s"}, {"recipient_id", "s"}, {"timestamp", "s"},
	{"message_hash", "s"}, {"attestation_level", "s"}, {"correlation_id", "s?"},
	{"event_type", "s"}, {"response_level", "s"}, {"policy_checks", "a"},
	{"archive_ref", "s?"}, {"archive_sha256", "s?"}, {"verifier_id", "s"},
}

var (
	capsuleAssurance = map[string]any{
		"attestation_mode": "self_attested", "effect_mode": "not_applicable", "ledger_mode": "standalone",
	}
	blockingLevels    = []string{"block", "quarantine", "rate_limit"}
	rfc3339UTC        = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$`)
	envelopeHexBytes  = regexp.MustCompile(`^(?:[0-9a-f]{2})+$`)
	capsuleTopCompare = []struct{ member, field string }{
		{"action_id", "id"}, {"operator", "organization_id"}, {"developer", "agent_id"},
	}
)

// capsuleDisposition is the disposition SPEC.md gives a response level.
func capsuleDisposition(responseLevel string) map[string]any {
	switch responseLevel {
	case "block", "quarantine":
		return map[string]any{"approver": "policy", "decision": "reject", "human_disposed": false, "verdict_class": "blocked"}
	case "rate_limit":
		return map[string]any{"approver": "policy", "decision": "reject", "human_disposed": false, "verdict_class": "denied"}
	}
	return map[string]any{"approver": "policy", "decision": "accept", "human_disposed": false}
}

// capsuleConstraints is one constraint record per policy check, in order.
func capsuleConstraints(checks []signedPolicyCheck) []any {
	out := make([]any, 0, len(checks))
	for _, check := range checks {
		deny := check.Decision != nil && *check.Decision == "deny"
		result, severity := "pass", "unspecified"
		if deny {
			result = "fail"
		}
		if check.Severity != nil {
			severity = *check.Severity
		}
		blocking := deny && check.ResponseLevel != nil && slices.Contains(blockingLevels, *check.ResponseLevel)
		out = append(out, map[string]any{"id": policyCheckConstraint, "result": result, "severity": severity, "blocking": blocking})
	}
	return out
}

// capsulePolicyChecks reads an audit record's policy checks: objects with
// exactly policy_id, decision, response_level and severity, each a string or
// null.
func capsulePolicyChecks(value any) ([]signedPolicyCheck, bool) {
	items, ok := value.([]any)
	if !ok {
		return nil, false
	}
	out := make([]signedPolicyCheck, 0, len(items))
	for _, item := range items {
		fields, ok := item.(map[string]any)
		if !ok || len(fields) != 4 {
			return nil, false
		}
		var check signedPolicyCheck
		for _, f := range []struct {
			name string
			into **string
		}{{"policy_id", &check.PolicyID}, {"decision", &check.Decision}, {"response_level", &check.ResponseLevel}, {"severity", &check.Severity}} {
			v, present := fields[f.name]
			if !present {
				return nil, false
			}
			switch x := v.(type) {
			case string:
				*f.into = &x
			case nil:
			default:
				return nil, false
			}
		}
		out = append(out, check)
	}
	return out, true
}

// capsuleProfileProblem says why a capsule is not one Spellguard states, or
// returns "" when it is.
func capsuleProfileProblem(capsule map[string]any) string {
	members := make([]string, 0, len(capsule))
	for name := range capsule {
		members = append(members, name)
	}
	sort.Strings(members)
	if !slices.Equal(members, capsuleMembers) {
		var extra, missing []string
		for _, name := range members {
			if !slices.Contains(capsuleMembers, name) {
				extra = append(extra, name)
			}
		}
		for _, name := range capsuleMembers {
			if !slices.Contains(members, name) {
				missing = append(missing, name)
			}
		}
		var parts []string
		if len(extra) > 0 {
			parts = append(parts, "it has "+strings.Join(extra, ", "))
		}
		if len(missing) > 0 {
			parts = append(parts, "it lacks "+strings.Join(missing, ", "))
		}
		return strings.Join(parts, " and ")
	}
	if capsule["spec_version"] != capsuleSpecVersion {
		return "spec_version is not " + capsuleSpecVersion
	}
	if capsule["format_version"] != "4" || capsule["canonicalization_id"] != "jcs" {
		return "it is not format 4 with JCS"
	}
	if capsule["action_type"] != "decide" {
		return "action_type is not decide"
	}
	for _, name := range []string{"action_id", "operator", "developer", "timestamp"} {
		if _, ok := capsule[name].(string); !ok {
			return name + " is not a string"
		}
	}
	if !rfc3339UTC.MatchString(capsule["timestamp"].(string)) {
		return "timestamp is not RFC 3339 UTC"
	}
	if !deepEqual(capsule["assurance"], capsuleAssurance) {
		return "assurance is not self_attested, not_applicable, standalone"
	}
	record, ok := capsule[auditRecordMember].(map[string]any)
	if !ok {
		return auditRecordMember + " is not an object"
	}
	if len(record) != len(auditRecordFields) {
		return auditRecordMember + " does not hold exactly the signed record's values"
	}
	for _, f := range auditRecordFields {
		v, present := record[f.name]
		if !present {
			return auditRecordMember + " has no " + f.name
		}
		_, isString := v.(string)
		switch {
		case f.kind == "n" && v != int64(Format):
			return auditRecordMember + " is not format 1"
		case f.kind == "s" && !isString:
			return auditRecordMember + "." + f.name + " is not a string"
		case f.kind == "s?" && !isString && v != nil:
			return auditRecordMember + "." + f.name + " is not a string or null"
		}
	}
	checks, ok := capsulePolicyChecks(record["policy_checks"])
	if !ok {
		return auditRecordMember + ".policy_checks is not a list of policy checks"
	}
	management := capsuleSigner(capsule) == "management"
	eventType := record["event_type"].(string)
	if statesPersonsDecision(capsule) {
		if !management {
			return fmt.Sprintf("a person's decision is recorded by %s, not %q", managementVerifierID, record["verifier_id"].(string))
		}
		decision, known := humanApprovalDecisions[eventType]
		if !known {
			return fmt.Sprintf("a person's decision is stated only for event_type hitl.accepted or hitl.rejected, not %q", eventType)
		}
		if !deepEqual(capsule["disposition"], humanDisposition(decision)) {
			return fmt.Sprintf("its disposition is not the one event_type %q gives", eventType)
		}
		if len(checks) != 0 || !deepEqual(capsule["constraints"], []any{}) {
			return "a person's decision has no policy checks and no constraints"
		}
		return ""
	}
	// Every other capsule, a Verifier's or a Management statement, takes its
	// disposition and constraints from the record. A person's decision event
	// is never a Management statement.
	if management && strings.HasPrefix(eventType, personEventPrefix) {
		return fmt.Sprintf("event_type %q is a person's decision, which Management states only with approver human", eventType)
	}
	responseLevel := record["response_level"].(string)
	if !deepEqual(capsule["disposition"], capsuleDisposition(responseLevel)) {
		return fmt.Sprintf("its disposition is not the one response_level %q gives", responseLevel)
	}
	if !deepEqual(capsule["constraints"], capsuleConstraints(checks)) {
		return "its constraints are not the ones its policy checks give"
	}
	return ""
}

// capsuleClass1 is a capsule's Class 1 verification as the audit checker runs
// it: the capsule draft's JSON rules, its format and canonicalization
// declarations, and its capsule_id, which must recompute (checks 1 and 2).
// It returns the capsule and its capsule ID, or why it fails.
//
// That is the whole of Class 1 for any capsule that also passes
// capsuleProfileProblem, which the audit checker requires as well: the
// profile fixes every member's type and value, so check 1's typing holds;
// it admits no effect, chain, references, cross_party, provenance_mode,
// retention or epoch_id, so checks 3, 5, 6 and 9 have nothing to read; its
// effect_mode is not_applicable, which is what check 7 derives without an
// effect and what check 4 requires of a blocked or denied verdict; and its
// registry values are registered (an unregistered one would be informational
// under check 8 anyway). A capsule outside the profile is capsule_invalid
// whichever check refuses it, so checking it against Class 1 rules the
// profile already excludes would change no outcome.
func capsuleClass1(text string) (map[string]any, string, string) {
	capsule, id, err := readCapsule([]byte(text))
	if err != nil {
		code := "not_an_object"
		if e, ok := err.(*capsuleError); ok {
			code = e.code
		}
		return nil, "", fmt.Sprintf("%s (%s)", code, err.Error())
	}
	carried, ok := capsule["capsule_id"].(string)
	if !ok {
		return nil, "", "capsule_id is missing or not a string"
	}
	if carried != id {
		return nil, "", fmt.Sprintf("capsule_id_mismatch (it recomputes to %s)", id)
	}
	return capsule, id, ""
}

type capsuleOutcome struct {
	state     string
	capsuleID string
	code      string
	message   string
	diff      []FieldDiff
}

// metadataStatement is the statement text a record Management wrote holds in
// metadata.<member>, if any: the approval statement of a person's decision,
// or the statement of any other.
func metadataStatement(record map[string]json.RawMessage, member string) (string, bool) {
	var metadata any
	if json.Unmarshal(record["metadata"], &metadata) != nil {
		return "", false
	}
	if text, ok := metadata.(string); ok {
		if json.Unmarshal([]byte(text), &metadata) != nil {
			return "", false
		}
	}
	fields, ok := metadata.(map[string]any)
	if !ok {
		return "", false
	}
	text, ok := fields[member].(string)
	return text, ok
}

// checkRecordCapsule applies SPEC.md's capsule table to one exported record,
// whose top-level fields are given.
func checkRecordCapsule(record map[string]json.RawMessage, line ExportedRecord, keys trustedKeys) capsuleOutcome {
	if line.Capsule == nil {
		return capsuleOutcome{state: CapsuleNone}
	}
	capsule, id, why := capsuleClass1(*line.Capsule)
	if capsule == nil {
		return capsuleOutcome{state: CapsuleInvalid, code: CodeCapsuleInvalid, message: fmt.Sprintf("The capsule fails Class 1 verification: %s.", why)}
	}
	invalid := func(code, message string) capsuleOutcome {
		return capsuleOutcome{state: CapsuleInvalid, capsuleID: id, code: code, message: message}
	}
	if problem := capsuleProfileProblem(capsule); problem != "" {
		return invalid(CodeCapsuleInvalid, fmt.Sprintf("The capsule is not one Spellguard states: %s.", problem))
	}
	if line.CapsuleEnvelope == nil || !envelopeHexBytes.MatchString(*line.CapsuleEnvelope) {
		return invalid(CodeCapsuleSignatureInvalid, "The capsule has no Producer Envelope in the export.")
	}
	envelope, _ := hex.DecodeString(*line.CapsuleEnvelope)
	signed := verifyProducerEnvelope(id, envelope)
	if signed.code != "" {
		return invalid(CodeCapsuleSignatureInvalid, fmt.Sprintf("The capsule's Producer Envelope does not verify: %s (%s).", signed.code, signed.detail))
	}
	// A record Management wrote (verifier_id management-worker) is
	// Management's to state, and every other capsule a Verifier's: each is
	// checked only against its own signer's keys. A Verifier key never vouches
	// for a record that claims to be Management's.
	signer := capsuleSigner(capsule)
	keyID := KeyID(signed.publicKey)
	var key *trustedKey
	label, unknown, statedBy := "Verifier key", fmt.Sprintf("The capsule's envelope is signed with key %s, which the export does not hold as a trusted Verifier key, so its values were not compared.", keyID), "the Verifier"
	if signer == "management" {
		key = keys.management
		label = "Management's audit key"
		unknown = fmt.Sprintf("The capsule states a record Management wrote, and its envelope is signed with key %s, which the export does not hold as Management's trusted audit key, so its values were not compared.", keyID)
		statedBy = "Management"
	} else if k, ok := keys.verifier[keyID]; ok {
		key = &k
	}
	if key == nil || !bytes.Equal(key.publicKey, signed.publicKey) {
		return capsuleOutcome{state: CapsuleUnverified, capsuleID: id, code: CodeCapsuleKeyUnknown, message: unknown}
	}
	diff := compareCapsule(record, capsule)
	if signer == "management" {
		// The record holds its statement (for a person's decision, the
		// approval statement naming the person) in its metadata, and the
		// capsule commits to it through message_hash: the statement must
		// still hash to it.
		// Management always writes the statement: one that is gone no
		// longer states what the capsule committed to.
		member := managementStatementMember(capsule)
		stated, _ := capsule[auditRecordMember].(map[string]any)["message_hash"].(string)
		now := json.RawMessage("null")
		matches := false
		if text, ok := metadataStatement(record, member); ok {
			sum := sha256.Sum256([]byte(text))
			digest := hex.EncodeToString(sum[:])
			now, _ = json.Marshal("sha256 " + digest)
			matches = digest == strings.ToLower(stated)
		}
		if !matches {
			was, _ := json.Marshal("sha256 " + stated)
			diff = append(diff, FieldDiff{Field: "metadata." + member, Now: now, Was: was})
		}
	}
	if len(diff) > 0 {
		out := invalid(CodeCapsuleFieldMismatch, fmt.Sprintf("Changed after %s stated it as a capsule: %s.", statedBy, DescribeCapsuleDiff(diff)))
		out.diff = diff
		return out
	}
	at := capsule["timestamp"].(string)
	if t, ok := parseTime(at); !ok || t.Before(key.uploaded) {
		return capsuleOutcome{
			state: CapsuleUnverified, capsuleID: id, code: CodeCapsulePredatesKey,
			message: fmt.Sprintf("The capsule is signed with %s %s, published %s, after the capsule's time %s, so the key cannot vouch for it.", label, keyID, isoTime(key.uploaded), at),
		}
	}
	return capsuleOutcome{state: CapsuleValid, capsuleID: id}
}

// compareCapsule returns each value a capsule states that differs from the
// record's, in order: action_id, operator, developer and timestamp, then the
// audit record's fields by the signed record's rules, each field once.
func compareCapsule(record map[string]json.RawMessage, capsule map[string]any) []FieldDiff {
	null := json.RawMessage("null")
	now := func(name string) json.RawMessage {
		if raw, ok := record[name]; ok {
			return compactRaw(raw)
		}
		return null
	}
	stated := func(value any) json.RawMessage {
		raw, err := appendJCS(nil, value)
		if err != nil {
			return null
		}
		return raw
	}
	var diff []FieldDiff
	for _, c := range capsuleTopCompare {
		var value string
		if json.Unmarshal(record[c.field], &value) != nil || value != capsule[c.member] {
			diff = append(diff, FieldDiff{Field: c.member, Now: now(c.field), Was: stated(capsule[c.member])})
		}
	}
	capsuleAt, okC := parseTime(capsule["timestamp"].(string))
	var recordAt string
	okR := json.Unmarshal(record["timestamp"], &recordAt) == nil
	recordTime, okT := parseTime(recordAt)
	if !okC || !okR || !okT || capsuleAt.UnixMilli() != recordTime.UnixMilli() {
		diff = append(diff, FieldDiff{Field: "timestamp", Now: now("timestamp"), Was: stated(capsule["timestamp"])})
	}
	values := map[string]json.RawMessage{}
	for name, value := range capsule[auditRecordMember].(map[string]any) {
		values[name] = stated(value)
	}
	for _, d := range compareSigned(record, values) {
		if !slices.ContainsFunc(diff, func(x FieldDiff) bool { return x.Field == d.Field }) {
			diff = append(diff, d)
		}
	}
	return diff
}

// DescribeCapsuleDiff describes a capsule diff the way the reports print it.
func DescribeCapsuleDiff(diff []FieldDiff) string {
	parts := make([]string, 0, len(diff))
	for _, d := range diff {
		parts = append(parts, fmt.Sprintf("%s is %s, was stated as %s", d.Field, compactRaw(d.Now), compactRaw(d.Was)))
	}
	return strings.Join(parts, "; ")
}
