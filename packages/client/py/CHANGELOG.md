# Changelog

## Unreleased

- **The tool wrappers are MCP Guard.** On the managed path,
  `check_tool_policy` (and `spellguard_tool`, the LangChain and the CrewAI
  wrappers) ask MCP Guard's route, `/v1/mcp/evaluate`, through
  `spellguard_ctls.verdict`, and read an answer only once the attested
  Verifier signed it for that request. Each call is in the audit log as
  before, and now on the agent's timeline under SDK Tools with the first
  200 characters of its arguments or result, kept in clear (none for a call a
  policy blocked or redacted, or for an organization with a sealed audit
  archive). A directly
  configured agent without a management token keeps asking
  `/v1/tools/check`. Needs a Verifier from the same release.

- **Behavior change: `fail_open` applies only when the Verifier can't be
  reached** (no channel, a network error or timeout, a 5xx with no decision).
  A refusal (4xx), an unreadable answer, and an answer no attested Verifier
  signed now block with `fail_open` set, as in MCP Guard. A 5xx with no
  decision is reported as `verifier_unreachable` (was `verifier_refused`); an
  unsigned answer is the new `verifier_unverified`.

- **A bare agent name reaches only your own organization (#2323).**
  `generate_text` sent a prompt to whichever organization's agent held a
  name it detected, so "send this to the report-generator" could reach
  another organization. A name is now `agent` for an agent in your
  organization, or `org/agent` for one in the organization with slug `org`.
  Detection keeps an `org/agent` address only when the prompt writes it out,
  and never reads part of one as a bare name. Discovery sends the address
  whole, with the agent's channel token, which the Verifier needs to resolve
  a bare name. The Verifier enforces the same rule whatever an SDK sends.

- **`report_dependencies` works with the agent's own secret and the URL agents
  configure (#2232).** Management accepted only a person's session or an API
  key on the dependency report, so the agent secret the SDK sends was refused
  with 401 and no agent's packages ever arrived. A management URL ending in
  `/v1`, as agents configure it, also posted to `/v1/v1/…` and got 404.
  Management now accepts an agent's secret for that agent's own report, and the
  SDK posts to one `/v1` whether the URL ends in it or not.

- **The management token is renewed before a registration presents an
  expired one.** Discovery gives the agent a management token that expires an
  hour later, and every registration with the Verifier presents it. The
  Verifier refuses an expired one with 401 `Invalid management token`, even
  alongside a valid agent secret. The SDK never renewed it, so an agent that had
  to register again after its first hour (the Verifier had forgotten its
  channel token, or another instance of the agent had replaced it, #1603) was
  refused until it restarted, and the tool check's re-register below failed
  the same way. A registration within five minutes of the token's expiry now
  re-runs discovery first, with the agent secret it was discovered with, and
  registers with the new token. A token passed to `configure()` directly has
  no discovery to renew it and is presented as before.

- **A tool check re-registers once when its channel token is stale
  (#1603).** The Verifier answers `/v1/tools/check` with 401 when it no longer
  knows the channel's token: it restarted or rotated its keys, the token
  expired, or another instance of the agent registered since (it keeps one
  token per agent). A send already re-registered and retried once on that
  answer; a tool check failed closed with `verifier_refused` until something
  else re-registered, so an agent with two instances, like a demo fleet agent
  that the fleet also sends as, had every tool call refused. `check_tool_policy`
  now re-registers once and asks again; a second 401 still fails closed.

- **A first-contact refusal is no longer reported as a bypass (#1858).** A
  plaintext delivery that passed the signature check came from the agent's
  own Verifier, which had no key for the agent yet. `/_spellguard/receive`
  still refuses it with `reason: "plaintext_refused"`, and the Verifier still
  delivers once more, encrypted (#1528). It no longer posts a
  `plaintext_refused` report to management, which showed every org admin a
  "Possible Spellguard bypass" notice for the Verifier's own first delivery.
  `DeliveryBypassReason` drops `plaintext_refused`. Management ignores the
  report from older SDKs.

- **Decrypt failures name their reason (#1528).** `/_spellguard/receive`
  answers a delivery it cannot decrypt with `reason: "decrypt_failed"` next to
  the existing error. The Verifier reads it, with `plaintext_refused`, as a sign
  that its key for the agent is out of date, and delivers once more to the key
  the agent registered while refusing. An older Verifier ignores the field.

- **Bypass alerts (#1407).** `/_spellguard/receive` reports each delivery it
  refuses, and each one it accepts unverified in report-only mode, to
  management's `POST /v1/agents/:id/delivery-bypass` with the agent secret.
  Management alerts the organization's owners and admins on the dashboard. The
  report is fire-and-forget on the app's event loop, sent at most once per
  outcome and reason every five minutes, and skipped when the agent has no
  secret or no management URL (`management_url`, `SPELLGUARD_MANAGEMENT_URL`
  or `SPELLGUARD_BASE_URL`). A Verifier outage is not reported. Needs a
  management server with the route; an older one answers 404, which the SDK
  ignores.
