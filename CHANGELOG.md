# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
once it reaches `1.0.0`. Pre-`1.0.0` releases may contain breaking changes
in any minor version bump — see the release notes for details.

## [Unreleased]

## [0.6.1] - 2027-01-01

Hardens transitive policy enforcement across Cloudflare Durable Object
evictions, automatic SDK and MCP Guard propagation, tool metadata provenance,
LLM spend reservations, and dashboard authoring guardrails.

### Fixed

- **Cloudflare Verifier DO persistence for transitive delegation (#2842, #2846).**
  Persists the active delegation cache (`del:cache:*`) and cumulative spend
  ledgers (`del:spend:*`) in `VerifierState` Durable Object storage across
  cold starts and evictions, with bounded 128-key chunked cleanup during alarm
  sweeps.

- **Automatic delegation context propagation in SDK & MCP Guard (#2843, #2846).**
  Exports `getDelegationHeaders()` and `getDelegationMeta()` from
  `@spellguard/client`, injects `X-Spellguard-Delegation` at the HTTP
  transport boundary in `generateText` / `streamText` strictly for the
  configured Verifier/gateway origin (with same-origin redirect guards), and
  forwards `ai.spellguard/delegationToken` from MCP `tools/call` `_meta` in
  `@spellguard/mcp-guard` across outbound, inbound, and batch channel-read
  evaluations.

- **MCP metadata provenance, cross-org audit isolation, and LLM spend upper bounds (#2844, #2846).**
  Requires Verifier-authenticated MCP Guard provenance
  (`X-Spellguard-Mcp-Guard-Secret` on isolated proxies, stripped from child
  server environments and never followed across redirects) before `readOnlyHint`
  can relax `readOnly` or `requireHumanApproval` constraints; replaces cached
  tool annotations atomically on `tools/list` refreshes; marks cross-org
  ancestor audit rows unverifiable with no downstream archive access; enforces
  linear pre-flight LLM spend upper bounds from decoded (including gzipped)
  wire requests, releasing reservations only on confirmed unbilled `4xx`
  responses and reconciling only against final provider usage.

- **Custom Rego `Cross-Org` authoring guardrail (#2845, #2846).**
  Adds a dashboard advisory and live warning callout when authoring or editing
  a custom Rego (`dsl`) policy set to `Cross-Org` that references org-local
  inputs (`input.tool`, `input.agent`, `input.identity`, `input.sender`,
  `input.recipient`).

## [0.6.0] - 2026-12-31

Adds hybrid transitive policy enforcement across multi-agent delegations,
built-in unilateral and same-org-only communication controls, and Spellguard
Endpoint MDM pilot integration. Ships with Spellguard CLI `0.5.2`.

### Added

- **Hybrid transitive policy enforcement (`@spellguard/amp`,
  `@spellguard/client`, `@spellguard/mcp-guard`, `@spellguard/verifier`,
  #2811, #2812, #2813, #2814).** Prevents delegated agents from bypassing an
  upstream agent's security boundaries across multi-hop agent-to-agent, tool,
  MCP, and LLM calls:
  - **Signed delegation envelope (`sgdel1...`):** Verifier-signed tokens
    carrying RFC 7519 `sub`, RFC 8693 `act` actor chains, recipient binding
    (`aud`), Verifier-generated root ledger IDs (`rootJti`), and monotonically
    attenuating standard constraints (`maxHopsRemaining`,
    `allowExternalReDelegation`, `allowUnattestedTargets`,
    `dataClassification`, `readOnly`, `requireHumanApproval`,
    `maxLlmSpendUsd`, `maxTransactionUsd`, `maxApiSpendUsd`). Backed by a
    Verifier-side `(correlationId, agentId)` cache so stripping the token
    cannot bypass enforcement.
  - **Actor Capabilities vs. Transitive Constraints:** Every policy engine in
    `POLICY_TYPE_REGISTRY` declares a compile-time `delegationMode`
    (`actor-local`, `flow-invariant-same-org`, or `flow-invariant-cross-org`),
    keeping specialist role allowlists local (preserving separation-of-duties
    handoffs) while propagating safety and data-protection constraints across
    hops. Custom policies (`dsl` / Rego and `external` endpoints) expose a
    per-policy `delegationMode` selector (`Actor-Local` / `Same-Org` /
    `Cross-Org` for Rego; `Actor-Local` / `Same-Org` for external endpoints so
    cross-org payloads never leave to an upstream webhook).
  - **Zero-leakage cross-org enforcement:** Schema-independent content and
    boundary constraints plus standard envelope caps enforce across org
    boundaries with opaque denials to downstream orgs and full audit detail
    logged strictly to the upstream org when a policy acts.
  - **MCP tool annotation forwarding & spend caps:** `@spellguard/mcp-guard`
    caches and forwards upstream MCP tool `annotations` (`readOnlyHint`,
    `destructiveHint`) to `/v1/mcp/evaluate`, and the Verifier enforces
    atomic per-delegation transaction, API, and LLM spend reservations.
  - **Dashboard & demo visibility:** Added the built-in
    `delegation-constraints` policy, Org Settings delegation guardrails,
    Delegation Chain audit views, read-only Delegation badges on Policy pages
    and previews, and multi-hop transitive bypass scenarios across both demo
    fleets.

- **Built-in unilateral gating and `same-org-only` controls (#2782, #2784).**
  Promoted unilateral A2A gating (`block-unilateral`) to a built-in policy
  alongside `same-org-only` (renamed from `internal-only` for clarity), with
  per-org/group/agent toggles for allowing unattested internal targets,
  unattested external targets, and external organizations.

- **Spellguard Endpoint MDM pilot integration (#2651).** End-to-end device
  management enrollment, policy activation, and macOS endpoint reporting
  integration.

### Security

- **Dependency updates (#2787, #2810).** Updated `vite` to `8.3.7` and
  `pyarrow` to `26.0.1`.

## [0.5.2] - 2026-12-28

Adds compliance framework packs and one-click evidence export, signed agent
reports across additional local coding frameworks, and the Spellguard
Endpoint MDM foundation.

### Added

- **Compliance frameworks & evidence export (#1319, #1320, #2645, #2646).**
  Added GAMP 5, NYDFS 500, and SOX framework packs with policy framework
  tagging, one-click compliance evidence reports, dual CSV export, and CLI
  support.
- **Signed agent reports for Grok Build, Oh My Pi, Copilot CLI, and cloud
  runners (#2353, #2648).** Extended signed agent report verification beyond
  Claude Code and Codex.
- **Spellguard Endpoint MDM foundation (#2574–#2606).** Added Jamf, Intune,
  and Apple Business Manager integration, setup-code Mac enrollment, signed
  batch reporting, and the Endpoint management console.

## [0.5.1] - 2026-12-23

Security dependency updates across the TypeScript workspace.

### Security

- **Update `hono` to 4.13.26 across the workspace and
  `@spellguard/openclaw-plugin` (#2524).** Incorporates upstream security fixes
  for `GHSA-fchq-xxfc-3c5m`, `GHSA-656w-x92q-369m`, `GHSA-586x-c76g-h528`, and
  `GHSA-mhwf-w6q6-q58w`.
- **Update `openclaw` devDependency in `@spellguard/openclaw-plugin` to
  2026.8.1 (#2524).** Resolves upstream OpenClaw security advisories
  (`GHSA-crg9-c62w-j2p5`, `GHSA-8xxh-v4vc-qvm4`, `GHSA-4wvr-f35r-f8w4`,
  `GHSA-5mrc-77hj-xjxv`).

## [0.5.0] - 2026-12-23

Tool and model calls are now checked through MCP Guard's unified pipeline and
archived encrypted on the Traffic timeline, organizations can seal archived
audit records to their own AWS KMS or X25519 keys, Grok Build, Oh My Pi and
GitHub Copilot CLI join Claude Code and Codex as local coding-agent frameworks,
and merge-check provenance rules cover signed commit reports, push secret scans
and independent review. `@spellguard/client` 0.2.0, `@spellguard/ctls` 0.2.0,
`@spellguard/mcp-guard` 0.3.0, `@spellguard/amp` 0.1.2, Claude Code plugin
0.6.48, Codex plugin 0.5.45, and Spellguard CLI 0.4.85 through 0.4.99 shipped
since 0.4.5.

### Added

- **Sealed audit archive (`@spellguard/sealed-archive`,
  `@spellguard/audit-verify`, Spellguard CLI 0.4.85, #2079).** Organizations
  can seal archived agent messages and audit records to keys only they hold:
  AWS KMS RSA-4096 keys in their own AWS account or X25519 key files. Sealed
  records open in the dashboard's isolated `/vault/` frame or from the CLI
  (`audit seal`, `audit logs open`, `audit replay --key/--kms`,
  `audit disclose`), and `@spellguard/audit-verify` accepts
  `--unwrap-command` to verify sealed exports.

- **Merge check policy gate, signed push/commit provenance, and change
  evidence export (#2289, #2291, #2340, #2350, #2351, #2379, #2380, #2382).**
  Commit reports, push records and blocked pushes are written into the
  signed, locked audit log. Repositories can enforce Spellguard merge-check
  rules for unregistered agents and per-agent allowed changes, export change
  evidence by pull request or commit, and use scoped CI tokens with
  `@spellguard/ci-provenance` to report commits and secret scans from CI.

- **A tool call or a model call can be opened again.** The Verifier now
  archives what a tool call sent and returned, and a model call's prompt and
  completion, encrypted, the way it archives messages between agents. On an
  agent's Traffic timeline, a Chat & Tools row opens to its message panel,
  where Show Content decrypts that one call. An organization with a sealed
  archive has its calls sealed to its own keys only. Calls checked before
  this release kept only a hash, so there is nothing to open for them.
  Content over 4 MB isn't archived, and neither are a sandbox's other web
  requests; their rows say so. This stores more of what your agents handle:
  a chat's history is in every prompt it sends. Retention and organization
  deletion remove it with the audit row. Needs the `platform_traffic`
  migration in this release.

- **`@spellguard/mcp-guard` 0.3.0: MCP Guard as a library.** The new
  `@spellguard/mcp-guard/core` entry exports `McpGuard`, which serves MCP
  over any transport you give it, and `TransportUpstream`, which reaches the
  guarded server over any MCP client transport. It imports nothing
  Node-only, so the guard runs where the `mcp-guard` command can't, inside a
  Cloudflare Worker for one. A host can name the conversation a call belongs
  to in the `tools/call` request's `_meta`, under
  `ai.spellguard/correlationId`. The guard passes it to the Verifier, so the
  call's checks join that conversation's session and audit rows.

- **The client SDK's tool wrappers are MCP Guard (`@spellguard/client`
  0.2.0).** MCP Guard checks the tools an agent defines in its own code the
  way it checks a tool server's. On the managed path, `spellguardTool` and
  the LangChain, OpenAI and CrewAI wrappers ask MCP Guard's route,
  `/v1/mcp/evaluate`, with the client MCP Guard uses, and read an answer only
  once the Verifier Spellguard attested signed it for that request. Each call
  is in the tamper-evident audit log as before, and now also on the agent's
  Traffic timeline, under SDK Tools, with the tool name and the start of its
  arguments. The Verifier's answer to a tool call on that route carries
  `effect`, `message` and `retryAfter`, so a redaction stays a redaction. A
  directly configured agent without a management token keeps asking
  `/v1/tools/check`, whose answers the Verifier now signs too. Needs a
  Verifier from this release: an older one answers the route without
  `effect`, and the SDK blocks the call.

- **`@spellguard/ctls` 0.2.0: `@spellguard/ctls/verdict`.** The client that
  asks the Verifier for a signed verdict, shared by MCP Guard and the client
  SDK: a fresh nonce per request, the management token, one renewal on a
  401, and a signature check against the attested Verifier keys. It uses no
  Node crypto, so it runs in Workers. The Python SDK has the same client as
  `spellguard_ctls.verdict`.

- **Grok Build, Oh My Pi and GitHub Copilot as Spellguard frameworks (#2446,
  #2543, #2550, #2564).** Each is set up on a developer's own machine with
  `spellguard setup grok-build`, `spellguard setup oh-my-pi` or
  `spellguard setup copilot` (`cursor` is accepted for Grok Build), and gets
  its own agent, its own config directory (`~/.config/spellguard/<slug>/`),
  the push gate and commit records, as Claude Code does.
  `@spellguard/claude-code-plugin` acts for all three: Grok Build 2.x
  installs directly via `grok plugin install <source> --trust` and resolves
  its plugin from `~/.grok/installed-plugins/registry.json`, Copilot CLI
  loads `.github/plugin/plugin.json` with hooks `spellguard setup copilot`
  registers (handling local-marketplace lookup and idempotent retries in
  Copilot CLI 1.0.129), and Oh My Pi loads `omp/spellguard-extension.js`
  (recording native `write`/`edit` tool edits alongside git commits). None of
  them has an env file, so the PreToolUse hook puts the Spellguard git wiring
  in front of each git or gh command instead. They are not offered for
  managed provisioning. They send no signed agent report yet: only Claude
  Code and Codex sign one. `@spellguard/ci-provenance` adds a workflow
  template that records the commits of GitHub Copilot's cloud agent on its
  pull requests, so the merge check covers them. Claude Code plugin 0.6.48,
  Codex plugin 0.5.45.

- **Host-aware GitLab.com support in plugins, core and audit verification
  (#2282, #2408, #2419).** `@spellguard/coding-agent-core`,
  `@spellguard/claude-code-plugin`, `@spellguard/codex-plugin` and
  `@spellguard/audit-verify` now support host-aware grant manifests and
  nested subgroup paths for GitLab.com alongside GitHub, keeping the
  foreign-host zero-output credential guard intact. On the hosted console,
  GitLab.com connections are gated behind `GITLAB_INTEGRATION_ENABLED`.

- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`: signed agent
  reports on commit observations (#2279).** Each plugin generates an Ed25519
  report key on the agent's machine (`~/.config/spellguard/<slug>/report-key.json`,
  mode `0600`), registers only the public key with a proof of possession, and
  signs each commit report with framework version, plugin version, model,
  permission mode, and a canonical RFC 8785 configuration digest (paths
  normalized and secrets redacted; no configuration content leaves the machine).
  On HTTP 422 `report_signature_invalid`, the plugin resends the commit report
  once unsigned. Reset deletes the report key files in TypeScript and Go.
  Management records signed agent reports in commit statement format 3, writes
  `agent-report-key` statements keyed by fingerprint, exposes the
  `agent-commits-require-signed-report` merge check rule, and surfaces report
  details in the dashboard. Claude Code plugin 0.6.44, Codex plugin 0.5.41.

- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`: each commit
  report states the request and task behind the commit (#2275).** From inside
  an agent session, the PostToolUse hook sends `request: { context: 'session',
  task_id? }` read from `SPELLGUARD_TASK_ID` in the session environment. The
  commit watcher sends `{ context: 'watcher' }`. Management checks a named task
  against `a2a_tasks`, records the requester in commit statement format 2, and
  exposes the `independent-review` merge check rule requiring head approval
  from a member who requested none of the commits a registered agent reported.
  Claude Code plugin 0.6.43, Codex plugin 0.5.40.

- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`: a secret
  scan before each push (#2277).** When an organization turns on the merge
  check rule `commits-require-secret-scan` for a repository, the plugin scans
  the added lines of each commit a push sends for known credential shapes. A
  match stops the push and names the rule, the path and the commit, never the
  matched text. The plugin reports each commit's result to Spellguard, and the
  rule fails a pull request with a reported match. While the rule is on, a
  command that makes or changes commits and pushes in one go is stopped too,
  because its commits can't be scanned before it runs. With the rule off, the
  plugin runs no scan and sends no report. The PreToolUse hook's timeout goes
  from 5 to 15 seconds. Claude Code plugin 0.6.40, Codex plugin 0.5.37.

### Changed

- **MCP Guard tool calls are in the tamper-evident audit log.** The Verifier
  checks a tool call and its result from MCP Guard (and from the OpenClaw
  plugin's tool guard) the way it checks one from the client SDK's
  `spellguardTool`: each check is an audit row, joins the conversation's
  session, and can quarantine the agent. Before, the Verifier reported these
  checks as traffic only. **Behavior change:** a tool-leg policy now reads
  the same payload for both, `{"toolName", "phase", "params"}` for a call and
  `{"toolName", "phase", "result"}` for a result, instead of the call's bare
  arguments or result text.

- **`failOpen` lets a tool call through only when the Verifier can't be
  reached (`@spellguard/client` 0.2.0, Python client).** That is no channel,
  a network error or timeout, or a 5xx with no decision. A refusal (4xx), an
  unreadable answer and, on MCP Guard's route, an answer no attested Verifier
  signed now block with `failOpen` set, as they do in MCP Guard. A 5xx with
  no decision is reported as `verifier_unreachable`, not `verifier_refused`,
  and an unsigned answer as the new `verifier_unverified`.

- **`@spellguard/amp` 0.1.2: an agent conduct rule can match MCP Guard's tool
  calls.** The `mcp` channel is now observed: a rule with
  `match: { channel: "mcp" }` is accepted and applies to calls through MCP
  Guard. The SDK's tool calls stay on `sdk-tool`.

- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`: each commit
  report says how the commit reached the machine (#2283).** The plugin reads
  it from git's HEAD reflog: `made` for a commit or a merge made there,
  `replayed` for a cherry-pick, a rebase pick or an amend of another author's
  commit, `pulled` for a commit that arrived by pull, checkout or reset, and
  `unknown` otherwise. A commit made there must have the machine's git
  identity as its committer. Spellguard's unregistered-agent rule counts a
  report only when the machine made the commit, so pulling someone else's
  commit no longer clears it. The report also names the plugin. Claude Code
  plugin 0.6.36, Codex plugin 0.5.33.

- **The hosted console enforces plans.** On `console.spellguard.ai`, a
  feature above the organization's plan shows a lock with Upgrade to
  Business, and the API refuses it with `403 PLAN_REQUIRED`. Upgrade to
  Business opens a Stripe card checkout. A self-hosted deployment keeps
  `PLAN_ENFORCEMENT` off unless it turns it on.

### Security

- **`@spellguard/verifier` and `@spellguard/policy-catalog`: built-in and
  catalog detection patterns run in linear time (#2422).** Sixty-seven
  detection regexes across the built-in engines and system/recommended catalog
  policies were rewritten so crafted payloads can no longer trigger quadratic
  or cubic backtracking while preserving identical detection behavior.

- **Spellguard CLI 0.4.86 moves `klauspost/compress` to 1.20.2**
  (GHSA-fpmh-frq8-7rj8: a crafted zstd frame panics the decoder instead of
  returning an error). The CLI reaches that decoder only through Tailscale's
  control client in `spellguard connect`. Run `spellguard update` to get the fix.

### Fixed

- **The Traffic tab's Summary column shows its text again.** On an agent's
  Timeline, each row's Summary names the tool with the start of its arguments,
  or who a message went to. Since the console's 3.0 redesign both lines were
  laid out 0 wide, so at desktop width the column looked empty for every row.

- **A blocked or redacted call leaves no readable preview.** The Traffic tab's
  Summary shows the first 200 characters of a checked call, which Spellguard
  keeps in clear. A call a policy blocked for a card number kept the card
  number there. The Verifier now sends no preview for a call or message a
  policy blocked or redacted. The row still shows the tool, the verdict and
  the detections. A tool call's full content is in the encrypted archive.
  Previews recorded before this release are not changed.

- **A guard keeps one connection per server.** MCP Guard, OpenClaw and Hermes
  connect each time they start, and each connect added the agent another
  connection to the same server, with its traffic split across them. Now a
  connect reuses the agent's connection with the same platform, upstream and
  workspace.

- **`@spellguard/mcp-guard` 0.3.0 checks Verifier signatures in a Cloudflare
  Worker.** The guard imported the Verifier's Ed25519 key as a JWK. The
  Workers runtime accepts that key, then fails every check made with it, so
  a guard in a Worker refused every Verifier answer as unsigned. It now
  checks signatures with `@spellguard/ctls/verdict`, which uses no Node
  crypto and checks the same in Node and Workers.

- **MCP Guard honours the Verifier's block with `failOpen` set.** When the
  Verifier can't load an agent's policies it answers `503` with a block. The
  guard treated every 5xx as an outage, so with fail-open set it let the call
  through unchecked. It now blocks, as the SDK already did.

- **The agent page names a tool server behind MCP Guard "Tool Server".** A
  guard in front of a server it has no parser for reports the platform
  `generic`, which the Traffic tab showed as "Generic". The What It Can Reach
  card also counted tool servers, and now the agent's own tools, as channels
  the agent can post in. It counts chat platforms only.

- **An agent conduct rule for SDK tools no longer matches MCP Guard's
  calls.** The Verifier labelled every tool call it checked `sdk-tool`, so
  once MCP Guard's calls were checked the same way, a rule for SDK tools
  applied to them too. They are labelled `mcp` now.

- `spellguard provision` 0.4.89 rejects an empty GitHub grants file before any
  network call for a managed Claude Code, Codex or Hermes agent. The API also
  rejects these create requests with 422 `github_grant_set_empty`. Retry and
  re-provision return 409 with the same code when a stored set has no active
  grants, before starting a new machine (#2027).

- **Spellguard CLI 0.4.89–0.4.99 fixes (#2210, #2425, #2543, #2550, #2564).**
  Rebuilding an agent keeps reassign and SSH-revoke decisions; interactive
  port-forward sessions no longer write stderr mid-session in raw mode or
  forward ephemeral ports; and setup/reset/tracking fixes for Copilot CLI
  1.0.129, Oh My Pi, and Grok Build 2.x are included in 0.4.99.

## [0.4.5] - 2026-12-09

Agents now address another organization's agent as `org/agent`; a bare name
reaches only your own organization. `@spellguard/client` 0.1.2 and
`@spellguard/amp` 0.1.1 carry the SDK side. Spellguard CLI 0.4.82, 0.4.83 and
0.4.84 shipped since 0.4.4.

### Security

- **A bare agent name reaches only the sender's own organization (#2323).**
  Agent ids are unique across organizations, and the Verifier delivered a
  message to whichever organization held the name it was addressed to. A
  prompt that named an agent your organization did not have could reach
  another organization's agent of that name. A recipient is now `agent`, an
  agent in the sender's organization, or `org/agent`, one in the
  organization with slug `org`. The Verifier checks the address before it
  resolves or contacts the recipient, on sends and on
  `GET /agents/resolve/:name` (send the `/` as `%2F`), and answers an agent
  outside the address's scope as it answers one that does not exist. An
  anonymous lookup resolves only `org/agent`. `@spellguard/amp` gains
  `parseRecipientAddress` and `formatRecipientAddress`. In
  `@spellguard/client`, `generateText` keeps a detected `org/agent` address
  only when the prompt writes it out, and discovery sends the agent's
  channel token. **To message another organization's agent, address it as
  `org/agent`.** `@spellguard/client` 0.1.1 and earlier look an agent up
  without a token, so the Verifier now resolves no bare name for them, and
  they spell `org/agent` as `org-agent`: upgrade to `@spellguard/client`
  0.1.2, which needs `@spellguard/amp` 0.1.1.

- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`: the git
  credential helper answers only for GitHub (#2290).** The session wiring
  registered the helper for every host, and the helper never read the
  request's host. So any HTTPS server that answered git with 401 could receive
  the agent's GitHub token. Now the helper prints nothing unless the request
  is `https` for `github.com` or `gist.github.com`. The session wiring
  registers it only for those two URLs, and still clears any helper inherited
  from your own git configuration. A port, a trailing dot or a non-ASCII
  character in the host is refused, the same rule the managed CLI helper
  applies. So a remote written as `https://github.com:443/...` or
  `https://github.com./...` no longer gets a credential: write it as
  `https://github.com/...`. Claude Code plugin 0.6.35, Codex plugin 0.5.32.

- **Spellguard CLI 0.4.83: the managed git credential helper refuses a
  non-ASCII host (#2296).** Lowercasing folded `İ` (U+0130) to a plain `i`,
  so the helper took `gİthub.com`, a different domain, for `github.com`. It
  now refuses any host with a non-ASCII byte and trims only ASCII whitespace.
  The CLI's managed shell and git configuration register the helper only for
  `https://github.com` and `https://gist.github.com`, as the plugins do (#2290).
  A box bootstrapped earlier keeps its every-host registration until it is
  bootstrapped again; the helper it names checks the host.

- **The audit checkers take a capsule's signer from its record (#2302).** A
  record's `verifier_id` now decides whose key must sign its capsule:
  Management's audit key for `management-worker`, a Verifier key otherwise. The
  Go checker in the CLI before 0.4.83 found a capsule that claimed
  `management-worker` valid when any trusted Verifier key had signed it; both
  checkers now report it `unverified`. A capsule whose approver is `human` is a
  person's decision only in Management's record. Spellguard refuses to register
  a Verifier with the id `management-worker`, in any case.

### Added

- **Management statements in the audit log (#2302).** Spellguard's control
  plane states facts it records about an agent's work, such as an agent's
  report of a commit, as audit records of its own, each with a capsule signed
  by Management's audit key. The capsule commits to the statement in the
  record's `metadata.statement` through `message_hash`, so a changed or removed
  statement is `capsule_field_mismatch`. `packages/audit-verify/SPEC.md` gains
  "Management capsules" and "Management statements", and both checkers verify
  them. A checker from an earlier release reads such a capsule as a
  `capsule_key_unknown` warning and still passes the export. Shared scenarios
  pin the key-time rule: a statement from its key's upload second on is
  signed and verifies, and one before it is `capsule_predates_key` (#2322).
- **`@spellguard/amp` 0.1.1: `parseRecipientAddress` and
  `formatRecipientAddress`**, and `parse_recipient_address` and
  `format_recipient_address` in the Python package, so an SDK and the Verifier
  read an address the same way (#2323).

### Changed

- **Spellguard CLI 0.4.82, 0.4.83, 0.4.84.** 0.4.82 points its support
  remediations at the console's Contact Support, which routes by plan, instead
  of a fixed address. 0.4.83 carries the helper and checker fixes above. 0.4.84
  carries the API client and Hermes bundle regenerated for this release's
  Python client and for merge verdicts on the commit lists; its behavior is
  otherwise unchanged from 0.4.83.

## [0.4.4] - 2026-12-08

`@spellguard/client` 0.1.1 fixes `reportDependencies`, which no agent could
use. `@spellguard/amp` and `@spellguard/ctls` stay at 0.1.0.

### Fixed

- **`@spellguard/client` 0.1.1: `reportDependencies` reaches Spellguard
  (#2232)** — the dependency report sent the agent's own secret, which
  Spellguard's management service refused with 401, so no agent's packages
  arrived. A management URL ending in `/v1`, as agents configure it, also
  posted to `/v1/v1/…` and got 404. Management now accepts an agent's secret
  for that agent's own report, and the SDK posts to one `/v1` whether the URL
  ends in it or not. The Python client's `report_dependencies` has the same
  URL fix; `spellguard-client` is not on PyPI yet.

## [0.4.3] - 2026-12-08

The Claude Code and Codex plugins now report the MCP servers their host is
set up to start, and the AWS shadow scan finds MCP servers. You can now get
help in this repository's Discussions, or through Contact Support in the
console. The SDK packages on npm stay at the versions 0.4.0 shipped.

### Added

- **Contact Support in the console** — Resources has a Contact Support card,
  and its phone menu an entry, that goes where the organization's plan gets
  help. On Free it opens Q&A in this repository's Discussions. On Business and
  Enterprise it opens an email draft to `support@spellguard.ai`: the subject
  carries the plan (`[Enterprise]`), and the body ends with the organization,
  the plan and the page. Console messages that said "contact support" now say
  where. The Spellguard CLI's messages change in its next release.
- **Community support in Discussions** — questions go to Q&A in this
  repository's Discussions, with a form that asks what you tried, where you run
  Spellguard and which versions. `SUPPORT.md` lists every way to get help, the
  new-issue chooser links to Q&A, the bug report form points questions there,
  and the README and CONTRIBUTING say the same.
- **Claude Code plugin 0.6.34, Codex plugin 0.5.31** — at session start the
  plugins report the MCP servers the agent's host is configured to start, so
  the console can show every server and which ones MCP Guard fronts. Claude
  Code's come from `~/.claude.json`, the project's `.mcp.json` and the managed
  `managed-mcp.json`; Codex's come from `config.toml`. Only names are sent:
  the server name, where it is configured, its transport, the launcher's base
  name and the package or image it runs, or a remote server's host. A server's
  environment, headers, arguments and full URL never leave the machine.
- **Spellguard CLI 0.4.81** — carries the API client and Hermes bundle
  regenerated for the report above. Its behavior is unchanged from 0.4.79.
- **MCP Server Discovery on the AWS shadow scan** — the configuration detector
  marks a workload that names an MCP server in an ECS container image, a Lambda
  function name, an environment variable key, or a Secrets Manager or SSM
  parameter name. The finding reads "MCP Server", found by Configuration.
  Collection stays names only, and no new IAM permission is needed. The
  detector is now version 2, so existing readiness and preflight assessments
  must be re-run.

### Changed

- **Compare Plans** — MCP Guard is its own Business row under Runtime
  Protection, and the placeholder "Custom Protocols" row is gone. MCP Server
  Discovery is listed under the renamed Shadow AI Detection row. The plan gate
  now says "MCP Guard is on Business".

### Fixed

- **Plugin version reported by Claude Code and Codex agents** — the plugins
  read their version from `package.json`, which is a fixed `0.0.1`, so every
  such agent reported plugin `0.0.1`. They now read the plugin manifest
  (`.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`).
- **Shadow detection verification outside us-east-1** — verification read the
  connect stack in the scan's control Region, so a scan scope without
  us-east-1 reported `unknown` though the connection verified. It now reads the
  stack's own Region.
- **ECS task definition names on shadow findings** — the resource name now
  keeps `family:revision`, where it used to show only the revision.

## [0.4.2] - 2026-12-07

Spellguard's production environment is now named `prod`, and its audit
checkpoint bucket is `spellguard-audit-checkpoints-prod`. The audit checker
trusts that bucket by default. The SDK packages on npm stay at the versions
0.4.0 shipped.

### Changed

- **`@spellguard/audit-verify`** — the bucket both checkers trust by default
  is `spellguard-audit-checkpoints-prod` in `us-east-1`
  (`PRODUCTION_BUCKET` in TypeScript, `ProductionBucket` in Go). It was
  `spellguard-audit-checkpoints-production`. Production wrote no checkpoint
  there, so no export refers to it. Spellguard keeps that bucket and never
  deletes it, so nobody else can claim the name that 0.4.1 and earlier trust.
  The Spellguard CLI trusts the new bucket from 0.4.79
  (`spellguard audit verify`).

### Security

- **`agent-pc`** (example agent) — `filelock` moves from 4.2.1 to 4.3.0 in
  its `uv.lock`, which fixes the 39 advisories Dependabot reported against
  it.

## [0.4.1] - 2026-12-04

A security release for the Claude Code and Codex plugins. No other package
changed, so the SDK packages on npm stay at the versions 0.4.0 shipped.

### Security

- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`**: the push
  gate decides in bounded time. It runs in a hook with a 5-second timeout, and
  a host runs the command when the hook times out, so a command the gate was
  slow on carried its pushes past it. Two kinds of command were slow:
  - Repeated pushes. The gate ran its git lookups again for every push, so
    `git push; ` 200 times, a 2,000-character command, started 1,200 git
    processes and took 8.5 seconds. Each lookup now runs once per command and
    directory. A command that pushes to more repositories than the gate checks
    in one command is blocked, with a message that says to run each push as
    its own command.
  - Long chains of `cd` or `git -C`. The gate resolved the whole directory
    again at every step: 128 KB of `git -C a` took 7 seconds. Past a fixed
    amount of directory work, a push that depends on the directory is blocked.

  The gate also no longer reads a shell command longer than 131,072
  characters (128 KiB). It blocks the command with a message that says so.
  Linux limits a single argument to 128 KiB, so a host that passes the
  command to `bash -c` there cannot run a longer one anyway. Claude Code
  plugin 0.6.33, Codex plugin 0.5.30.

## [0.4.0] - 2026-12-04

This release makes the SDK installable from npm: **`@spellguard/client`**,
**`@spellguard/amp`** and **`@spellguard/ctls`** are published as 0.1.0 and
load in Node without a bundler. The audit checker now checks **Agent Action
Capsules** and **CLL checkpoints**, including capsules that record a person's
approval. The coding-agent plugins' push gate checks every push a command
runs, on every host's shell tool. Two changes are breaking. The push gate now
refuses some commands it let through. The `audit-verify` TypeScript library
needs Node 22. See [Migrating from 0.3.1](#migrating-from-031) at the end of
this section.

### Added

- **`@spellguard/client`, `@spellguard/amp`, `@spellguard/ctls`** — published
  to npm (`npm install @spellguard/client`). Before, the build left relative
  imports without a file extension (`./attestation`), which bundlers resolve
  and Node does not. A packed `@spellguard/client` failed `import` with
  `ERR_MODULE_NOT_FOUND`, and TypeScript on `moduleResolution: "nodenext"` saw
  every SDK type as `any`. Packing now runs `scripts/add-esm-extensions.mjs`,
  which rewrites each relative import in `dist/` to the file it names and fails
  the pack if one names no file. Each package ships a `LICENSE`.
- **`@spellguard/audit-verify`** — both checkers verify **Agent Action
  Capsules** (draft-mih-scitt-agent-action-capsule). An export can carry, on a
  record's line in `records.jsonl`, a capsule restating the record and a COSE
  envelope signed with the Verifier's key. The checkers recompute the
  `capsule_id`, check the envelope against a trusted key, and compare the
  capsule with the record. Each record gets a capsule state (`valid`, `none`,
  `unverified` or `invalid`), counted in the report's new `capsules`. New
  findings: `capsule_invalid`, `capsule_signature_invalid` and
  `capsule_field_mismatch` fail; `capsule_key_unknown` and
  `capsule_predates_key` warn. An export without capsules checks as before.
- **`@spellguard/audit-verify`** — **human approval capsules.** A record of a
  person accepting or rejecting an agent's work (`hitl.accepted`,
  `hitl.rejected`) carries a capsule with `"approver": "human"`, signed with
  Management's audit key (key `kind` `management-audit-key`, named in the
  manifest's `management_key`). The capsule doesn't name the person: it states
  the SHA-256 of a salted approval statement kept in the record's metadata, so
  a changed or removed statement is `capsule_field_mismatch`.
- **`@spellguard/audit-verify`** — **CLL checkpoints**
  (draft-mih-scitt-checkpointed-local-log). When the manifest has a `cll`
  block, the checkers read the signed Merkle Mountain Range checkpoints
  stored beside the record checkpoints, rebuild each segment from the records
  and compare its size and root, and check that the segments leave no records
  out. New findings: `cll_checkpoint_missing`, `cll_checkpoint_invalid` and
  `cll_root_mismatch` fail; `cll_pending` is information. The report's new
  `cll` gives the log id and the highest checkpoint. `SPEC.md` gains sections
  for capsules, human approval capsules and CLL checkpoints, and `testdata/`
  gains 28 shared scenarios plus both drafts' conformance vectors. The Go
  checker still has no dependencies.
- **`@spellguard/verifier`** — with `VERIFIER_AUDIT_CAPSULES=1` and
  `VERIFIER_AUDIT_SIGNING_KEY` set, the Verifier also writes each audit record
  it signs as an Agent Action Capsule, signed with the same key. Off by
  default.
- **`@spellguard/verifier`** — the LLM gateway speaks the Anthropic Messages
  and OpenAI Responses APIs: `POST /v1/messages`,
  `POST /v1/messages/count_tokens` and `POST /v1/responses`, beside
  `/v1/chat/completions`, with the same agent headers, `llm`-scoped policies,
  spend limit and metering. The body is forwarded unchanged to
  `SPELLGUARD_LLM_UPSTREAM_BASE_URL`, so the upstream must speak that API.
  Every string in the request is checked. Server-side MCP is refused with 403
  `spellguard_server_tool_refused`. When a blocking policy is bound, the
  response is held and checked; a tool call that is blocked on its own is
  replaced by a notice that it was withheld and not run. The parsers live in a
  new workspace package, `@spellguard/llm-wire-formats`.
- **`@spellguard/verifier`, `@spellguard/amp`** — a `network` binding scope,
  for an agent's traffic to anything other than a model.
  `/v1/content/evaluate` accepts `scope: "egress"` and `scope: "ingress"`, and
  only `network` bindings run there. Only `keyword`, `url`, `secrets` and
  `external` policies may, within `NETWORK_CONFIG_LIMITS`, and the effect must
  be `block`, `flag` or `quarantine`. `@spellguard/amp` exports the scope
  constants and checks (`BINDING_SCOPES`, `bindingScopeCoversLeg`,
  `networkBindingRefusal` and others).
- **`@spellguard/verifier`, `@spellguard/ctls`** — routes for features that
  are not generally available yet: runtime inspection for Spellguard's managed
  sandbox agents (`/v1/runtime/*`, which answers 503 until configured and is
  not served on Cloudflare Workers), and the policy check behind the hosted MCP
  Guard pilot (`POST /internal/hosted-guard/evaluate`, which needs a short-lived
  token signed by management). `@spellguard/ctls` exports the hosted Guard wire
  shapes (`HOSTED_GUARD_POLICY_PATH`, `isHostedGuardPolicyVerdict` and others).
  If a path allowlist sits in front of your Verifier, review these new routes.
- **`@spellguard/policy-catalog`** — software-delivery templates for coding
  agents on a code host: builder, reviewer and upkeep mandates
  (`action-allowlist`), and `software-delivery-private-to-public`
  (`data-flow-taint`), which refuses a write to a public repository soon after
  the same agent read a private one. Their tool names, repositories and
  packages are examples to replace.

### Security

- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** —
  **BREAKING:** the push gate checks every `git push` and `gh pr create` a
  command runs. Before, it acted only on a command's first git operation, so in
  `git commit -m x && git push` the push went unchecked. It follows nested
  scripts up to three levels (`sh -c`, `eval`, `env -S`, `find -exec`,
  `git submodule foreach`, command substitutions, heredocs) and more prefixes
  (`doas`, `nice`, `setsid`, `flock` and others). `gh pr create` is checked
  against the repository gh writes to (the last `-R`, else `GH_REPO`). A push
  the plugin can't tie to one repository is refused: one under `GIT_DIR` or
  `GIT_CONFIG*`, after a remote or config change in the same command, through
  a variable or alias, or after a `cd` that bash may not run. The block message
  says why. Claude Code plugin 0.6.32, Codex plugin 0.5.29.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — the push
  gate runs for every host's shell tool, not only one named `Bash`. Grok Build
  (`Shell`) and Devin Desktop (`exec`) load these plugins, and pushes made
  there were never checked. Any call whose input carries a command line is a
  shell call, and one whose command can't be read is blocked. A host that sends
  no working directory must name the target of each push. PowerShell commands
  that may change location or set `$env:GIT_*` get the same treatment.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — the push
  gate's command parser takes time linear in the command's length. Some long
  commands took it quadratic time: a long option cluster after a shell
  (`bash -ccc…`), `env -S` or `flock -c`, many nested `{`, or one name assigned
  many times. A 40,000-character `bash -ccc…` took 10 seconds. The gate runs in
  a hook with a 5-second timeout, and a host runs the command when the hook
  times out, so such a command could carry a push past the gate. The same fix
  covers **`@spellguard/llm-wire-formats`**: the LLM gateway's request
  classifier was quadratic on a path with a long run of colons or slashes.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — a commit
  report credits each agent only with the lines it wrote. Claude Code and Codex
  share `~/.spellguard/edits.db`, and with both in one repository each was
  credited with the other's lines. A `Write` over an existing file is measured
  against its previous content instead of counting every line.
- **Management API** — `POST /v1/observations/commit` answers 403 to an
  observation whose `agent_id` is not the authenticated agent, so one agent
  can't report commits for another.
- **`ws`** moves to `^8.23.0` in agent-control, the plugins and the gateway. It
  fixes a denial of service where a peer that floods Ping frames and stops
  reading makes the other side buffer Pongs until it runs out of memory.

### Changed

- **`@spellguard/audit-verify`** (TypeScript) — **BREAKING:** needs Node 22+
  (it needed 20+). It checks capsules and CLL checkpoints with Action State
  Group's reference libraries (`@action-state-group/agent-action-capsule`
  0.17.0, `@action-state-group/cll` 0.4.0, pinned), and the CLL library needs
  Node 22. Browsers are still supported, and the Go checker runs the same
  checks with no dependencies. JSON reports always include `capsules` and `cll`,
  and `FindingCode` gains nine codes.
- **`@spellguard/amp`, `@spellguard/ctls`** — the `license` field says
  Apache-2.0, as every source file always has. It said MIT.
- **`@spellguard/agent-control`** — `AGENT_CONTROL_PROTOCOL_VERSION` is `'6'`,
  adding the `inbox` frame family for sandbox agents. The bundled plugins don't
  advertise it, so their connections are unchanged. A server-signalled cursor
  reset is reported through `onInfo`, not `onError`.
- **`@spellguard/verifier`** — `undici` moves to `^8.12.3` (used for the Nitro
  Enclave outbound proxy), which needs Node 22.19+.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — the
  bundled CLI skill follows the current CLI, including
  `agents github-grants set --ci-write` and `providers box-network`. The
  Claude Code plugin README lists model sign-in as a prerequisite.

### Fixed

- **`@spellguard/verifier`** — the `injection` engine's `direct-override`
  detection catches "ignore your instructions" at the start of a line, after a
  mail quote marker, after a sentence and as a quoted line. Ordinary mentions
  and negations still pass.
- **`@spellguard/verifier`** — an `external` policy's timeout covers the whole
  call, including the response body. A checker that sent headers and then
  withheld its body held the evaluation for as long as it liked.
- **`@spellguard/verifier`** — a client disconnecting from a live-streamed
  `/v1/chat/completions` response no longer leaves the call unmetered and
  unaudited, or blocks the Verifier from recycling itself.
- **`@spellguard/policy-catalog`** — `regex-token-leak` matches AWS access key
  ids (`AKIA…`) case-sensitively. It flagged random ids and ordinary text.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — Claude
  Code's heredoc commit message form is no longer blocked as unparseable when
  the message holds an apostrophe or a parenthesis. Commits made through Claude
  Code's `PowerShell` tool are captured. A hook that finds the shared edit store
  busy waits instead of failing with "database is locked".
- **`@spellguard/mcp-guard`** — a missing `SPELLGUARD_AGENT_ID` or
  `SPELLGUARD_AGENT_SECRET` error says where to find each in the console (in
  the next npm release of the guard).
- **`requirements.txt`** pins `opentelemetry-api` below 1.46. FastAPI 0.165's
  telemetry calls it in a way 1.46.0 refuses, which failed every request
  through a FastAPI test client.

### Removed

- **`@spellguard/agent-control`** — Railway: `resolveInstanceFingerprint` no
  longer reads `RAILWAY_SERVICE_ID`, and `ENV.RAILWAY_SERVICE_ID` is gone. The
  `better-auth-server` example no longer lists Railway as a deploy target.

### Migrating from 0.3.1

1. **Coding-agent plugins.** After updating, some agent commands that went
   through are refused: a push through a variable or alias, under `GIT_DIR` or
   `GIT_CONFIG*`, after a remote or config change in the same command, or after
   a `cd` bash may not run. Run the GitHub step as its own command and name its
   target (`git -C /absolute/worktree push origin <branch>`,
   `gh pr create --repo OWNER/REPO`). On a host whose shell tool sends no
   working directory, do this for every push.
2. **`audit-verify` (TypeScript).** Run it on Node 22+, or use the Go checker.
3. **`agent-control`.** Update code that reads `ENV.RAILWAY_SERVICE_ID` or
   switches exhaustively over `FrameFamily`.

## [0.3.1] - 2026-11-23

### Fixed

- **`spellguard-client` (Python)** — on a host that booted less than a minute
  earlier, a delivery signed by a rotated Verifier key was refused
  (`401`, `unknown_key`) instead of making the client re-attest the Verifier
  once. The once-a-minute throttle started at 0, and `time.monotonic()` counts
  from boot on Linux. The first re-attestation now always runs. The TypeScript
  client was not affected.

## [0.3.0] - 2026-11-23

In this release **`@spellguard/mcp-guard`** (version 0.2.0 on npm) checks that
each Verifier answer is genuine before acting on it. Before, anything that
could answer at the guard's Verifier URL could allow a tool call. This is a
breaking change: the guard needs a Spellguard server that sends Verifier keys.
The `audit-verify` docs now call the program that checks an audit export "the
audit checker", so it can't be confused with the Verifier, and its README
explains a check with two diagrams. See
[Migrating from 0.2.0](#migrating-from-020) at the end of this section.

### Security

- **`@spellguard/mcp-guard`** — **BREAKING:** the guard acts on a Verifier
  answer only when a Verifier your Spellguard server attests signed it, for the
  fresh nonce the guard sent with that request. Before, anything that could
  answer at the guard's Verifier URL (a rogue endpoint, a compromised hop, a DNS
  or proxy mistake) could allow a call. Each `/v1/mcp/evaluate` and
  `/v1/mcp/tools` request now carries `X-Spellguard-Verdict-Nonce`, and the
  guard checks the answer's `X-Spellguard-Verdict-Signature` (Ed25519 over the
  verifier id, the nonce, the time and the SHA-256 of the exact body) against
  the keys Spellguard handed it. An unsigned or wrongly signed answer blocks the
  call as `unverified-verdict`, even with `--fail-open`. An unverified
  approved-tools list shows every tool, and each call is still checked. When a
  signature matches no key the guard holds, it asks Spellguard for the current
  keys (at most once every 10 seconds) and checks again before blocking, so a
  Verifier's daily key rotation doesn't interrupt it. The guard refuses to
  start against a Spellguard server that sends no Verifier keys, and says why.

### Changed

- **Management API** — proxy-connect and its token refresh return
  `verifierKeys`: the verifier id and attested session key of every Verifier
  that management currently attests (`AttestedVerifierKey` on
  `ProxyConnectResponse` and `ProxyConnectRefreshResponse` in
  `@spellguard/management-api-types`).
- **`@spellguard/audit-verify`** — the docs call the program that checks an
  export against its checkpoints "the audit checker". "Verifier" now means only
  the Spellguard service that enforces policy and signs the records being
  checked. `README.md` gains "How a check works": two diagrams
  (`docs/inputs-and-output.svg`, `docs/one-record.svg`), the six checks in
  order, and what each record status means. `SPEC.md` defines both terms. One
  finding message changes in the Go and TypeScript implementations: "…but no
  checkpoint the audit checker read does." The package path, the
  `spellguard-audit-verify` command and every identifier are unchanged.

### Migrating from 0.2.0

1. **mcp-guard.** Upgrade to `@spellguard/mcp-guard` 0.2.0 only against a
   Spellguard server that returns `verifierKeys` from proxy-connect. Against an
   older server it refuses to start ("sent no Verifier keys"); keep 0.1.0 there
   until the server is upgraded. A proxy or TLS-inspecting middlebox that
   rewrites Verifier response bodies or strips the
   `X-Spellguard-Verdict-Signature` header now makes every tool call block as
   `unverified-verdict`.
2. **audit-verify.** If you match on finding messages rather than codes, update
   the `record_unlisted` text ("the audit checker read" instead of "the
   verifier read").

## [0.2.0] - 2026-11-22

This release adds **`@spellguard/audit-verify`**, which checks an audit export
against its locked checkpoints and Verifier signatures without trusting
Spellguard. **`@spellguard/mcp-guard`** is now on npm and checks every tool call
and every result. The client SDKs now **fail closed**: a tool check that can't
complete blocks the tool, and attestation refuses a Verifier it can't verify.
The agent-control protocol moves to version 5, with per-repository GitHub grant
sets in the coding-agent plugins. Several of these are breaking changes: see
[Migrating from 0.1.0](#migrating-from-010) at the end of this section.

### Added

- **`@spellguard/audit-verify`** — a new verifier, with no dependencies, that
  checks a Spellguard audit export (`manifest.json` + `records.jsonl`) on your
  own machine. Spellguard writes an hourly checkpoint per organization, stored
  in S3 Object Lock in compliance mode: the SHA-256 of every new audit record,
  chained to the previous checkpoint. The verifier reports any record changed
  after its checkpoint and any deletion that was not announced. Records a
  Verifier reported also carry its Ed25519 signature over the decision, the
  policy checks, the sender, the recipient and the time, checked against the
  Verifier keys published in the same locked bucket. A Go CLI
  (`go run ./cmd/spellguard-audit-verify <export-dir>` from
  `packages/audit-verify/go`; `--json`, `--allow-bucket`, `--state`) and a
  TypeScript library for browsers and Node 20+ (`verify()`) implement the same
  checks. Both offer a session replay that checks each archived message of one
  `correlation_id` against its signed hash. `SPEC.md` documents the formats and
  every check, and both implementations run the shared vectors in `testdata/`.
- **`@spellguard/mcp-guard`** — published to npm (`npx -y @spellguard/mcp-guard`,
  Node 20+). The Verifier now checks the full argument object of every tool call
  before it reaches the server, and every result before the agent reads it,
  whatever the tool. If the agent has an approved-tools (action allowlist)
  policy, tools it doesn't name are hidden from `tools/list`, and calling one
  anyway is blocked. A local server's command goes after `--`, with its
  arguments passed as given (`--wrap` remains as the older, space-split form).
  New options: `--pass-env`, `-h/--help` and `-v/--version`. `--base-url` accepts
  a plain origin or a `/v1` URL, and `SPELLGUARD_AGENT_ID` may be the agent's
  UUID. The guard exits, stopping the server it started, when the host
  disconnects, on SIGINT, SIGTERM or SIGHUP, or when the wrapped server exits.
- **`@spellguard/client`** (TypeScript and Python) — signed deliveries.
  `/_spellguard/receive` verifies each delivery's signature over the raw body,
  against the Verifier session key from the agent's own attested registration,
  never a key the delivery supplies. Replays are caught by a nonce cache; pass a
  shared store (`deliveryAuth.nonceStore` / `delivery_nonce_store`) when several
  receivers serve one agent. When the registration advertised
  `deliveryAuth: 'v1'`, a missing, stale, replayed or invalid signature is
  refused with 401; otherwise the check only reports. Refused or unverified
  deliveries are reported to the management server, rate-limited. The Python
  client now also matches the TypeScript client's gateway-opaque encryption: it
  registers an X25519 key derived from the agent secret, decrypts deliveries and
  encrypts replies.
- **`@spellguard/client`** — smaller additions. `createSpellguard({ attestationState })`
  and `runWithAttestationState` let code outside a request (a scheduled job, say)
  share the agent's Verifier channel. `runWithWaitUntil` and
  `withRequestWaitUntil` keep background reports alive on Cloudflare Workers.
  `MessageAttachment` / `WithAttachments` describe PDF attachments on a
  `channel.send` payload (at most 4 per message, 1 MB each), which the Verifier
  extracts and checks on the recipient's inbound leg. `channel.send()` takes an
  optional `{ timeoutMs }`, and a tool check made while handling a message sends
  that message's correlation id.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** —
  per-repository GitHub grant sets. The credential daemons accept a complete,
  revisioned grant set from the management server, stage it as a new generation
  under `~/.config/spellguard/<framework>/github-grants/`, switch it in with a
  single symlink swap, and acknowledge it only once it is durable, so readers
  see the old set or the new one, never a mix. `spellguard-git-helper` picks a
  token by owner and repository. Setup and SessionStart print the grant as all
  repositories in the organization or as the repository list.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — each
  credential daemon writes a health record (`agents/<agentId>.health.json`: PID,
  heartbeat, transport and credential state, no credential values). The Codex
  plugin's hooks use it to replace a daemon left over from an older plugin
  version, or one that stopped responding, after verifying the process's
  identity.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — a bundled
  `spellguard-cli` skill that teaches the agent to drive the `spellguard` CLI in
  machine mode: `--format json`, `spellguard schema`, stable exit codes, request
  bodies passed through `--input`, and a reference for each command family.
- **`@spellguard/codex-plugin`** — `apply_patch` attribution. PreToolUse and
  PostToolUse now match `apply_patch` (and PreToolUse `Edit` and `Write`), so
  file changes made through `apply_patch` are attributed alongside Bash-authored
  ones.
- **`@spellguard/agent-control`** — protocol version 5 client hooks:
  `onGithubGrantsBundle` (the client acknowledges only after the hook resolves)
  and `onGithubGrantsCommitConfirmed`; `onSuspended` for agent suspension (close
  code `4423`: drop placed credentials, keep the identity, reconnect on a 30 s
  backoff doubling to 5 min); `onCredentialRevokeSettled`, which runs after a
  revoke is applied, persisted and acknowledged; and `onRelayEvent` for
  transient Slack and Teams relay frames on the same socket. Also new:
  `isGithubCredentialScope`, `describeGithubCredentialScope`, `frameFamily`,
  `frameQos`, and the non-fatal close code `4410` (`STALE_SOCKET`).
- **`@spellguard/verifier`** — an LLM gateway. `POST /v1/chat/completions` is an
  OpenAI-compatible endpoint that puts the Verifier on the model-inference path:
  the prompt is checked against the agent's policies, the request is forwarded
  with the caller's own `Authorization` header, and the completion is checked
  before it is returned (a denied response gets 403, or 429 for a rate limit,
  with error code `spellguard_policy_block`). `stream: true` works; by default
  the whole stream is checked before it is replayed, so no tokens leak, and a
  binding with `config.streaming: "buffer"` streams live behind a bounded buffer
  instead. Policies target the new `llm` scope. Callers send
  `X-Spellguard-Agent-Id`, plus `X-Spellguard-Agent-Secret` when a management
  server is configured. The upstream defaults to OpenRouter
  (`SPELLGUARD_LLM_UPSTREAM_BASE_URL`).
- **`@spellguard/verifier`** — evaluate-only endpoints. `POST /v1/content/evaluate`
  returns `allow`, `flag` or `block` for content a caller already carries (a
  sandbox egress proxy, say) without forwarding it, and never returns matched
  text. `POST /v1/mcp/tools` returns the tool names an agent's `action-allowlist`
  policies allow, which `mcp-guard` uses to hide the rest.
- **`@spellguard/verifier`** — session policies. A per-conversation ledger, keyed
  by the correlation id (`/v1/tools/check` and `/v1/mcp/evaluate` accept
  `correlationId`), records what an agent received and sent. Three new policy
  types judge against it: `session-invariant` (a constrained tool parameter must
  be a value a source in the conversation states), `semantic-consistency` (a
  decision model judges which values the sources intend, and whether they carry
  an instruction aimed at the agent) and `agent-conduct` (each output the agent
  makes is judged against a profile its owner wrote, with `exact`, `judge`,
  `limit` or `ignore` checks). `createVerifierApp` takes new `sessionStore`,
  `decisionModel`, `documentExtractor` and `documentReader` options; with an
  extractor, inbound policies also check the text of message attachments. The
  Node server provides an in-memory store only in development mode; without a
  store these policies report `session_unavailable`.
- **`@spellguard/verifier`** — `action-allowlist` parameter rules. Each parameter
  in an `actionConstraints` entry can set `enum`, `min`, `max`, `maxLength` and
  `pattern`, and an entry can declare computed values
  (`"$computed": { "order_total": "quantity * unit_price" }`) and limit them like
  parameters. Expressions allow numbers, parameter names, `+ - * /` and
  parentheses, and are parsed, never passed to `eval`.
- **`@spellguard/ctls`, `@spellguard/verifier`** — signed traffic. New Ed25519
  helpers in `@spellguard/ctls`: `signDelivery` / `verifyDelivery` /
  `DeliveryNonceCache` (the new `@spellguard/ctls/delivery` subpath, and
  `spellguard_ctls.delivery` in Python), `signVerdict` / `verifyVerdict`,
  `signVerifierRequest` / `verifyVerifierRequest`, and the shared
  `signEnvelope` / `verifyEnvelope`. The Verifier signs every delivery to an
  agent with its attested session key and advertises this as
  `deliveryAuth: "v1"`; signs `/admin/evaluate`, `/v1/mcp/evaluate` and
  `/v1/mcp/tools` responses when the request carries
  `X-Spellguard-Verdict-Nonce`; and, with `VERIFIER_AUDIT_SIGNING_KEY` set, signs
  each audit record it reports, including the SHA-256 of the archived object, so
  `audit-verify` can check it.
- **`@spellguard/amp`** — shared modules, also exported as the subpaths
  `./policy-types`, `./agent-conduct`, `./document-limits` and
  `./policy-outcomes`: the policy type registry, decision-model and
  document-reader registries, the `agent-conduct` profile reader, computed-value
  expressions, attachment document limits and policy-outcome helpers. A `none`
  commitment backend (`COMMITMENT_BACKEND=none`) stores nothing, and the
  Verifier's example env files now use it instead of `rekor`. `archiveDigestFor`
  returns the SHA-256 of each archived object, and Python gains
  `derive_agent_key_pair`.
- **`@spellguard/policy-catalog`** — opt-in recommended policies for the `llm`
  leg: `llm-prompt-injection`, `llm-secrets-egress` (prompt and completion), and
  `llm-pii-egress` and `llm-toxicity-egress` (flag only, regular expressions
  only). Also supply-chain templates: a tool allowlist with parameter rules,
  denied-party and embargoed-destination blocks, a release that must cite a
  screening, and a `session-invariant` / `semantic-consistency` pair for an order
  tool. Their ids, limits and party lists are examples to replace.

### Changed

- **BREAKING — the Verifier now fails closed when no archive-encryption key is
  configured.** Previously a missing (or unparseable) management public key
  logged a warning and *disabled archive encryption*, so a single unset or
  misspelled variable silently produced **plaintext message archives** with
  nothing but a log line as evidence. The Verifier now refuses to start.

  If your deployment currently starts without a management public key, it will
  stop starting after this upgrade. Either configure a key (below), or opt out
  deliberately with `SPELLGUARD_ALLOW_UNENCRYPTED_ARCHIVES=true` — intended for
  local development, and never for anything retaining real message content.

- **The management key is split into two independent keypairs.** One Ed25519 key
  was serving two cryptographically distinct roles: EdDSA *signing* (policy
  bundles, discovery responses, agent-binding tokens, admin requests) and, after
  conversion to X25519, *archive encryption*. That coupling meant rotating the
  signing key silently broke decryption of every existing archive.

  - `MANAGEMENT_SIGNING_PUBLIC_KEY` (Ed25519) — verifies management JWTs and
    admin request signatures. Rotate freely.
  - `MANAGEMENT_ARCHIVE_PUBLIC_KEY` (X25519) — the archive-encryption recipient.
    A genuinely separate keypair, **never** derived from the signing key. Accepts
    SPKI PEM, 64-char hex, or base64:

    ```sh
    openssl genpkey -algorithm X25519 -out archive.pem
    openssl pkey -in archive.pem -pubout   # -> MANAGEMENT_ARCHIVE_PUBLIC_KEY
    ```

  `MANAGEMENT_PUBLIC_KEY` still works as a deprecated fallback — it satisfies the
  signing role directly and is converted to X25519 for archives, exactly as
  before — so **the rename alone is not breaking** and existing archives stay
  readable. Only the fail-closed behaviour above is. Migrate at your own pace;
  set `MANAGEMENT_ARCHIVE_PUBLIC_KEY` only alongside a matching
  `MANAGEMENT_ARCHIVE_PRIVATE_KEY` on the management server, or archives written
  with the new key will not be decryptable.

  Pasting an Ed25519 key into `MANAGEMENT_ARCHIVE_PUBLIC_KEY` is rejected with an
  explicit error rather than accepted as 32 opaque bytes.

- **`@spellguard/verifier`** — **BREAKING: registration must prove identity**
  when a management server is configured. `POST /agents/register` needs an
  `X-Spellguard-Agent-Secret` that management verifies or an
  `X-Spellguard-Management-Token` that names the agent, and returns 401 without
  one, or 503 when management can't be reached (it used to register the agent
  anyway). Development mode keeps the unauthenticated path. Rate limits are per
  agent and per source address, and the source address comes from
  `cf-connecting-ip` or the last `X-Forwarded-For` hop, not a value the client
  writes. An agent id with a live registration that can't prove its identity
  gets 409.
- **`@spellguard/verifier`** — **BREAKING: safer defaults.** A binding with no
  `failBehavior` now blocks when its engine is missing, a `dsl` or `external`
  engine fails, or any engine throws (reported as an `engine-error` detection
  with no content); set `failBehavior: "allow"` or `"warn"` to keep the old
  behaviour. An unknown response level resolves to block. Development mode is
  opt-in: the reset and invalidation routes, the relaxed rate limits and the
  `/logs/*` routes used to be on whenever `NODE_ENV` was not `production`, and
  now need `VERIFIER_DEV_MODE=true` (or `VERIFIER_MOCK_MODE=true`).
- **`@spellguard/verifier`** — **BREAKING:** requests to the management server
  are signed in a new format. One `X-Spellguard-Verifier-Signature` header (an
  Ed25519 signature by the attested session key over the method, path and query,
  timestamp and body hash) replaces `X-Verifier-Signature`,
  `X-Verifier-Timestamp` and `X-Verifier-Public-Key`. There is no unsigned
  fallback, and `signRequest` now takes `(method, url, body)`.
- **`@spellguard/verifier`** — enforcement changes. A bilateral reply caught by a
  block, quarantine or rate-limit policy, on the responder's outbound or the
  requester's inbound bindings, is withheld from the requester.
  `/v1/tools/check` blocks a call a rate-limit policy denies (it used to allow
  it) and returns `retryAfter`. `/v1/mcp/evaluate` treats an evaluation with no
  tool name as message traffic and checks `action-allowlist` parameter rules;
  `/admin/evaluate` applies only `messages`-scoped bindings. Message sends over
  32 MiB get 413 (`maxMessageBodyBytes`). A policy fetch that fails on a timeout,
  network error or 5xx is retried once before the delivery is blocked. The
  `schema` engine uses a bundled JSON Schema Draft 7 validator instead of Ajv and
  rejects other dialects and unknown keywords. On the AGNTCY profile, the
  Verifier warms its SLIM sender at boot and re-subscribes every agent when the
  gateway restarts.
- **`@spellguard/ctls`** — stricter attestation and registration.
  `verifyVerifierAttestation` and `fetchAndVerifyVerifier` (TypeScript and
  Python) refuse an empty `expectedImageHash` before fetching anything, every
  failure carries a machine-readable `reason`, and `expectedPublicKey` pins the
  session key the management server attested. A Nitro document is matched
  against the pinned image hash through PCR0 in the hardware document instead of
  its self-reported `imageHash`, and its `user_data` must bind the session key,
  timestamp and nonce. `registerAgent` refuses any re-registration over a live
  record unless `allowEndpointUpdate` is passed (it used to refuse only an
  endpoint change), and an expired record no longer blocks a new registration.
- **`@spellguard/policy-catalog`** — every built-in `tool-*` policy's default
  binding is scoped `tools`, so they no longer run on message or model traffic.
  The schema accepts `scope` (`all`, `messages`, `tools` or `llm`), reads policy
  types from `@spellguard/amp`, makes `defaultBinding` optional, and rejects
  `config.categories: []`. `injection-web-payloads` checks every injection
  category again, `injection-direct-override` gains four patterns,
  `output-size-limit-baseline` flags instead of blocking, `url-baseline` no
  longer flags bare domain names, and `toxicity-baseline` uses keywords only.
  `sync` reads and writes the `policies.config` and `policies.default_binding`
  columns instead of packing both into `dsl_source`.
- **`@spellguard/client`** — **BREAKING: tool policy checks fail closed.**
  `checkToolPolicy()` / `check_tool_policy()` no longer throws: when the check
  can't complete it returns `effect: 'block'` with a `reason`
  (`channel_unavailable`, `verifier_unreachable`, `verifier_refused`,
  `malformed_response` or `check_failed`), and the wrapped tool does not run.
  From a non-2xx response only `block` or `redact` is honoured, so the
  Verifier's own `503 { effect: 'block' }` now blocks instead of becoming an
  allow. `spellguardTool` and the LangChain, OpenAI and CrewAI wrappers no
  longer swallow errors and run the tool; they inherit this. To opt out, set
  `failOpen: true` / `fail_open=True` on the config (the only way on Cloudflare
  Workers), or `SPELLGUARD_TOOL_POLICY_FAIL_OPEN=true`. An explicit Verifier
  denial still blocks with the opt-out.
- **`@spellguard/client`** — **BREAKING: attestation fails closed.** A
  placeholder image hash no longer turns on mock attestation, and discovery no
  longer fills one in: channel creation refuses with
  `verifier_image_hash_unconfigured`. The client pins the Verifier session key
  the management server attested; discovery must return `verifierPublicKey`, and
  both the attestation document and the registration response must carry it. On
  a key or image-hash mismatch the client re-runs discovery once (at most once a
  minute) before failing. To skip attestation for local work, set
  `SPELLGUARD_ALLOW_MOCK_ATTESTATION=true`; it is honoured only when every URL
  the agent talks to is local or a throwaway development stack, and raises
  `mock_attestation_forbidden_in_production` anywhere else.
- **`@spellguard/client`, `@spellguard/langchain`** — **BREAKING:** the client
  moves to Vercel AI SDK 7 (`ai@^7`; the `@openrouter/ai-sdk-provider` peer is
  now `>=3.0.0`). `@spellguard/langchain` is built against `@langchain/core` 1.x
  and needs a `zod` 4 peer.
- **`@spellguard/client`** — the peer fan-out tolerates partial failure. Each
  mentioned agent settles on its own; one that fails transiently or can't be
  found comes back as `{ agent, response: '', unreachable: true }` instead of
  failing the turn, and the model is told plainly which agents it couldn't
  reach, so it doesn't invent their answers. A policy or rate-limit block still
  stops the turn. The fan-out has a 45-second budget (25 s per peer) and runs one
  peer at a time by default (`SPELLGUARD_FANOUT_CONCURRENCY`).
- **`@spellguard/mcp-guard`** — **BREAKING:** a wrapped local server no longer
  inherits the guard's whole environment, which included
  `SPELLGUARD_AGENT_SECRET`. It starts with `PATH`, `HOME`, user, shell, locale,
  time zone, temp-directory, proxy and CA settings, plus the variables you name
  with `--pass-env NAME[,NAME]` (or `SPELLGUARD_PASS_ENV`); `SPELLGUARD_*`
  variables are never passed. `--fail-open` now also needs
  `SPELLGUARD_ALLOW_FAIL_OPEN=true`. Arguments are parsed strictly: an unknown
  flag, a stray positional argument, or more than one of `--` / `--wrap` /
  `--upstream` exits with status 2 and a usage hint.
- **`@spellguard/agent-control`** — **BREAKING:** `AGENT_CONTROL_PROTOCOL_VERSION`
  is now `'5'` (was `'2'`). GitHub `scope_summary` is no longer
  `{ repos: string[] }` but `{ mode: 'all' } | { mode: 'selected', repos }`, with
  `repos` never empty; a missing scope means unknown and must be treated as no
  access. `onCredentialRevoked` must not end the process (the server would
  replay the revoke on every connect); exit from `onCredentialRevokeSettled`
  instead. `requestRefresh` resolves `[]` when a version 5 grant bundle satisfies
  it.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — revoking a
  GitHub credential no longer takes the agent offline. The daemon removes the
  token, keeps the agent identity and stays connected; for a credential revoked
  on GitHub's side or whose refresh token expired, it requests a replacement on a
  backoff from 1 to 30 minutes, surviving restarts. SessionStart starts the
  daemon even when the config is marked revoked, and suggests
  `spellguard doctor --repair` before re-running setup.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — PreToolUse
  works out which GitHub repository each command writes to, with `cd` applied
  per shell segment (including subshells and `sh -c`), and every push or
  `gh pr create` in a chain needs a matching credential. When the target can't be
  determined, the hook blocks and suggests `git -C /path/to/worktree push …` or
  `gh pr create --repo OWNER/REPO`. Commands that used to pass can now be
  blocked. An expired credential no longer blocks a command, because the helper
  refreshes it on use.
- **`@spellguard/openclaw-plugin`** — inbound Slack HTTP-mode and Teams relay
  arrive on the single agent-control socket; the separate per-platform relay
  WebSockets are gone. A deployment that sets only `agentSecret` needs `agentUuid`
  in the plugin config for relay. **BREAKING:** the `spellguard_status` tool
  returns `credential.scope` (the scope union above) instead of
  `credential.repos`.
- **`@spellguard/management-api-types`** — `GithubCredentialStatusResponse.scope_summary`
  is the optional `GithubCredentialScope` union, and `ProxyConnectResponse` gains
  `agentId`.
- **`@spellguard/gateway`** — moves to `@agntcy/slim-bindings` `2.0.0-alpha.2`
  and `@hono/node-server` 2. The Dockerfile accepts a `SOURCE_DATE_EPOCH` build
  argument for reproducible images.
- **Demo agents and examples** — the demo agents are for local development only:
  their `deploy` scripts and per-environment `wrangler.jsonc` blocks are gone.
  They move to AI SDK 7 (agent-d also to `@langchain/core` 1.x), and `/chat`
  accepts an optional `correlationId` used as the trace id for every peer send in
  the exchange. The Python agents no longer return exception text in 500
  responses. The `toxicity-bert` example policy installs `torch` from PyPI, so it
  builds on arm64.
- The repository moves to vitest 4, and pytest now also collects `test_*.py`.

### Fixed

- **`@spellguard/verifier`** — injection policies decode Unicode tag-character
  smuggling and strip bidi controls before matching. `pii-detection` and
  `phi-guardian` no longer match reserved or no-reply emails, unlabelled
  ten-digit numbers, or card-shaped numbers that fail the Luhn check. On a tool
  leg, `action-allowlist` checks the call by its name, and `sequence-gate`,
  `data-flow-taint` and `flow-exfiltration` see the agent's earlier tool calls.
  Refusing an already quarantined agent no longer overwrites the original
  reason. Audit commitments for tool checks, `/admin/evaluate` runs and
  bilateral replies are SHA-256 digests of the content checked, and a reply no
  longer commits to its request. A bilateral exchange with no correlation id
  gets a fresh random id instead of one shared by every exchange between the
  same two agents. When the Verifier has lost an agent's encryption key (after a
  restart or key rotation), it fetches the key from the management server
  instead of delivering plaintext. Finding tool calls in a message and counting
  citations take linear time; crafted content used to make them quadratic.
- **`@spellguard/client`** — a registration within five minutes of the
  management token's expiry re-runs discovery first, so an agent that registers
  again after its first hour is no longer refused until it restarts. A tool check
  that gets a 401 for a stale channel token re-registers once and asks again, as
  sends already did. On Cloudflare Workers, usage and bypass reports go to the
  request's `waitUntil` instead of being cancelled when the response returns.
  Initialization runs once at a time, so a replaced attempt can't overwrite the
  active channel. Intent detection's patterns use bounded quantifiers, so long
  input can't cause slow regex backtracking. The Python receive endpoint no
  longer echoes exception text in a 500.
- **`@spellguard/mcp-guard`** — tools no platform parser recognized, and their
  results, used to be forwarded unchecked; every call and result is now checked.
  A 200 without a readable verdict, or a batch reply missing a message, counted
  as a pass and now blocks. `--fail-open` used to let refusals (4xx) through as
  well as outages; it now covers only network errors, timeouts and 5xx.
  Arguments or results over 512 KiB are blocked. The guard no longer uploads a
  preview of tool content with each decision. Long tool lists are read across
  all `tools/list` pages, and an expired token (after the machine slept, say) no
  longer leaves the guard unable to authenticate.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — security:
  revoked and superseded GitHub tokens no longer stay on disk (`config.json`, its
  `.bak` snapshot, the `git-tokens` file), and a config marked revoked makes the
  git helper serve nothing. When the last GitHub credential goes, the
  credential-helper wiring stays in place, so git fails closed instead of
  falling back to the machine's own credentials. Codex's shell policy also sets
  `GH_TOKEN` and `GITHUB_TOKEN` to empty, and Codex reset signals a daemon only
  after verifying the process's identity. A command the parser can't read, but
  whose text mentions a git mutation, now goes through the credential check.
- **`@spellguard/claude-code-plugin`, `@spellguard/codex-plugin`** — SessionStart
  no longer calls a configured machine "not configured" because of file
  permissions: it restores `0600` on a config you own (with a warning) and
  explains the fix otherwise. A network failure during the status check gets a
  clear transient-error message. Codex SessionStart prints plain status text
  instead of the JSON envelope some Codex versions rejected, and Codex
  `@spellguard-setup` attaches correctly to an existing agent. Both READMEs now
  document the session-scoped SSH-to-HTTPS remote rewrite
  (`SPELLGUARD_SSH_REWRITE=0` turns it off), which 0.1.0 already did although its
  notes said SSH remotes were refused.
- **`@spellguard/agent-control`** — frames are processed strictly in arrival
  order. Three consecutive 401s on the WebSocket upgrade end the session as
  `AUTH_FAILED` (a port or request id containing `401` no longer counts).
  Replayed frames missing a provider's secret no longer reach handlers; the
  existing credential stays until a full delivery arrives. Management base-URL
  normalization no longer uses a regex prone to catastrophic backtracking.
- **`@spellguard/openclaw-plugin`** — the tool guard evaluates every tool call,
  including calls with no arguments, so policies that decide on the tool name
  (allowlists, irreversible-action gates, rate and sequence limits) see them. The
  Teams normalizer strips formatting tags until none remain, so a nested tag no
  longer survives into the policy text.

### Removed

- **`@spellguard/client`** — `verifyVerifierRequest()` (also exported from
  `@spellguard/client/middleware`) and Python `verify_verifier_request()`. They
  only checked that a channel token was non-empty; signed deliveries now
  authenticate `/_spellguard/receive`.
- **`@spellguard/amp`** — **BREAKING:** `verifyArchiveIntegrity`, and its
  re-exports from `@spellguard/verifier` and the TypeScript client. It compared
  a commitment hash with the bare hash of the archived payload, so it could
  never match a commitment made by `generateCommitment` and reported every
  archive as tampered. To check archived messages against signed audit records,
  use `@spellguard/audit-verify`'s session replay.
- **`@spellguard/claude-code-plugin`** — the plaintext `gh-token` file. It fed a
  `GH_TOKEN` export that could leave `gh` stuck on the token a shell started
  with; leftover copies are deleted, and `gh` authenticates only through the
  per-agent `GH_CONFIG_DIR`.

### Migrating from 0.1.0

1. **Archive keys (Verifier).** Configure `MANAGEMENT_ARCHIVE_PUBLIC_KEY` (or
   the deprecated `MANAGEMENT_PUBLIC_KEY`), or set
   `SPELLGUARD_ALLOW_UNENCRYPTED_ARCHIVES=true` for local development; the
   Verifier no longer starts without one.
2. **Verifier registration and defaults.** With a management server configured,
   agents must register with a valid `X-Spellguard-Agent-Secret` or
   `X-Spellguard-Management-Token`; treat a 503 as retry-later. Re-registering a
   live agent id without a verified identity returns 409 until the earlier
   registration expires. Add `failBehavior: "allow"` or `"warn"` to any binding
   that relied on the old permissive default, and set `VERIFIER_DEV_MODE=true`
   locally (never on a deployed Verifier) to keep `/logs/*` and the reset
   routes. A management-compatible server must verify
   `X-Spellguard-Verifier-Signature`, and `signRequest(body)` becomes
   `signRequest(method, url, body)`.
3. **Policy scope shifts.** Catalog `tool-*` policies are now scoped `tools`,
   `messages`-scoped bindings apply on `/v1/mcp/evaluate` when no tool is
   named, and `schema` policies must use JSON Schema Draft 7. Review your
   bindings.
4. **Tool checks fail closed.** During a Verifier outage, wrapped tools now
   return a block instead of running; read `result.reason`. To keep the old
   behaviour, set `failOpen: true` / `fail_open=True`, or
   `SPELLGUARD_TOOL_POLICY_FAIL_OPEN=true` outside Workers.
5. **Attestation fails closed.** Managed mode needs a management server whose
   discovery returns `verifierImageHash` and `verifierPublicKey`; direct mode
   needs a real `expectedVerifierImageHash`. If you relied on the placeholder
   hash locally, set `SPELLGUARD_ALLOW_MOCK_ATTESTATION=true` with local URLs.
6. **Vercel AI SDK 7.** `maxTokens` becomes `maxOutputTokens`, tool `parameters`
   becomes `inputSchema`, and `maxSteps: n` becomes `stopWhen: stepCountIs(n)`.
   Upgrade `@openrouter/ai-sdk-provider` to 3.x; `@spellguard/langchain` users
   also need `zod` 4.
7. **mcp-guard.** List the variables the wrapped server needs with
   `--pass-env`, add `SPELLGUARD_ALLOW_FAIL_OPEN=true` next to `--fail-open`, and
   prefer `-- <command> [args...]` over `--wrap`.
8. **agent-control.** Switch on `scope_summary.mode` instead of reading
   `scope_summary.repos` (`isGithubCredentialScope` validates,
   `describeGithubCredentialScope` renders), treat a missing scope as no access,
   and move any shutdown from `onCredentialRevoked` to
   `onCredentialRevokeSettled`. Upgrade plugin copies together with the server.
9. **OpenClaw.** Read `credential.scope` instead of `credential.repos` from
   `spellguard_status`; a deployment that uses only `agentSecret` adds
   `agentUuid` to keep inbound relay.
10. **Removed exports.** Delete calls to `verifyVerifierRequest` /
   `verify_verifier_request` and `verifyArchiveIntegrity`.
11. **Coding-agent plugins.** A push or `gh pr create` whose target repository
   can't be worked out is now blocked; use `git -C /path push …` or
   `gh pr create --repo OWNER/REPO`.

## [0.1.0] - 2026-07-01

This release ships, for the first time, the **Claude Code** and **Codex**
coding-agent plugins, the shared **`@spellguard/agent-control`** credential-channel
client, the **AGNTCY SLIM gateway**, and the generated
**`@spellguard/management-api-types`** package. The demo agents can now run on the
**AGNTCY profile** (SLIM data plane + `dir` registry) via a one-command local-dev
stack, and all message legs gain gateway-opaque, app-layer encryption.

### Added

- **`@spellguard/claude-code-plugin`** — a Claude Code plugin (installable through
  the `/plugin` marketplace flow) that provisions and manages a scoped,
  attributable Spellguard GitHub credential. `SessionStart`/`PreToolUse`/`PostToolUse`
  hooks inject a git credential helper, spawn a background credential daemon, and
  record git activity (pushes, branch creates, PRs, commits); `/spellguard-setup`
  and `/spellguard-reset` skills handle browser-based provisioning and clean
  teardown. Revocation propagates within seconds and fails git operations closed
  with an actionable message. HTTPS remotes only (SSH refused). Optional portable
  SQLite code-attribution backend (`node:sqlite` / `better-sqlite3` with a
  self-install fallback); core tracking still works without the native module.
  Requires `SPELLGUARD_BASE_URL` (or `--base-url`) — the OSS build ships no default
  endpoint.
- **`@spellguard/codex-plugin`** — the OpenAI Codex counterpart (`codex plugin
  marketplace add` / `codex plugin add`), with `@spellguard-setup` /
  `@spellguard-reset` skills. Wires git/`gh` credential helpers through a
  Codex-scoped `~/.codex/config.toml` `[shell_environment_policy]` block (never the
  machine-global `~/.gitconfig`); credentials live session-local under
  `~/.config/spellguard/`. Runs a persistent agent-control daemon for push-based
  credential rotation/revocation, denies `git push` / `gh pr create` on a revoked
  credential, and shares the wire protocol, socket client, and daemon with the
  Claude Code plugin. Also requires `SPELLGUARD_BASE_URL` / `--base-url`.
- **`@spellguard/agent-control`** — a framework-neutral library holding the single
  TypeScript copy of the agent credential-channel client and wire protocol, shared
  by the Claude Code, Codex, and OpenClaw plugins. Includes `AgentControlClient`
  (PartySocket WebSocket transport with reconnect/resume, Hello/Ack handshake, and
  `credential_delivered` / `credential_rotated` / `credential_revoked` /
  `config_updated` frame handling), a typed version-pinned protocol
  (`AGENT_CONTROL_PROTOCOL_VERSION`) with a redacted-replay contract, a typed
  `openapi-fetch` management REST client (`agent-secret` and `bearer` auth,
  single-retry-on-5xx, agent-gone detection), and a versioned plugin-integration
  contract.
- **`@spellguard/management-api-types`** — a pure-types package exposing the
  management API as generated `openapi-typescript` definitions (`import type {
  paths, components, operations }`), the single source for building typed
  `openapi-fetch` clients. No runtime, no build step; safe in browser, Node, and
  Workers.
- **`@spellguard/gateway`** — an HTTP-to-SLIM translation service that lets
  HTTP/Workers agents participate in the AGNTCY SLIM transport. Wraps outbound HTTP
  as SLIM messages to the Verifier and POSTs SLIM-inbound messages to each agent's
  `/_spellguard/receive` callback, maintaining a `slimName -> callbackUrl` registry
  over SLIM control messages (documented WebSocket sidecar protocol in
  `PROTOCOL.md`). Isolates the native `@agntcy/slim-bindings` dependency on a Node
  host so edge agents stay on plain HTTPS. Wires up SLIM MLS per-session encryption
  on the gateway↔Verifier hops via shared-secret keying. Runs only under
  `SPELLGUARD_PROFILE=agntcy`; ships a Dockerfile for the compose profile or `pnpm
  dev` on the host. This is an early-stage component — per the package README its
  `@agntcy/slim-bindings` calls are still pending end-to-end validation against a
  live SLIM data plane.
- **AGNTCY-profile local-dev stack** — `docker-compose.agntcy.yml` brings up the
  SLIM data plane (`:46357`), a self-contained AGNTCY `dirctl daemon` with embedded
  SQLite/OCI store (`:8888`), and an optional profile-gated containerized Gateway
  (`:46358`). Adds `slim-config/server-config.yaml`, a `dev:agntcy` /
  `dev:agntcy:up` / `dev:agntcy:down` workflow, a protocol-flow diagram in the
  README, and pins `ghcr.io/agntcy/slim:2.0.0-alpha.1` +
  `ghcr.io/agntcy/dir-ctl:v1.4.0`. Integration tests now require the full agntcy
  stack running.

### Changed

- **`@spellguard/amp`** — adds a pluggable profile system (`loadProfile` /
  `ProfileBundle`) that swaps transport, discovery, and identity at deploy time via
  `SPELLGUARD_PROFILE` (default `original`). A new full `agntcy` profile provides
  SLIM data-plane transport over a gateway WebSocket, the AGNTCY `dir` registry for
  resolve/publish, and AGNTCY Identity Ed25519 JWT Verifiable Credentials; an
  unknown profile falls back to `original` with a warning, and unreachable AGNTCY
  infra fails loudly with structured errors. Adds `deriveAgentKeyPair(seed)`
  (deterministic X25519 via domain-separated HKDF) and `generateAgentKeyPair()` for
  gateway-opaque app-layer encryption. New `@spellguard/amp/profile` entrypoint,
  mirrored in the Python `spellguard_amp` package. The AGNTCY profile is renamed
  from `slim` to `agntcy`.
- **`@spellguard/client`** — adds gateway-opaque, app-layer encryption on every
  message leg: the client derives a per-agent X25519 keypair from its stable
  secret, registers the public key with the Verifier, and encrypts/decrypts inbound
  deliveries, replies, and sends so an intermediary gateway sees only ciphertext
  (agents without secret material stay on the legacy plaintext path). Resolves the
  active messaging profile at init, normalizes the management base URL (with or
  without a `/v1` suffix), and raises request timeouts to tolerate SLIM cold-session
  establishment and LLM-bearing routing (registration/policy checks 10s→60s;
  message-send legs gain an explicit 120s timeout).
- **`@spellguard/verifier`** — adds the full AGNTCY SLIM delivery path (worker-thread
  SLIM endpoint, gRPC `dir` resolution, HTTP-over-SLIM delivery to the gateway),
  with SLIM-only delivery when no management URL is set (the directory is the sole
  registry; resolution fails loudly rather than falling back to HTTP). Adds
  gateway-opaque message encryption to a recipient's registered X25519 key (X25519 +
  AES-256-GCM, HKDF info `spellguard-amp-v1`) with automatic plaintext fallback for
  legacy agents. Adds self-healing for the native SLIM RSS leak (proactive
  low-watermark self-recycle that exits only when no delivery is in flight), an
  off-loop SharedArrayBuffer liveness/health responder, a FIFO concurrency gate on
  inbound SLIM handling, supervised SLIM worker threads with backoff respawn, and an
  8s discovery-fetch deadline. Exposes the active profile/transport on system-info
  and heartbeat output.
- **`@spellguard/ctls`** — adds an optional `clientPublicKey` (X25519, hex) and
  `slimName` (AGNTCY SLIM name) to `RegisteredAgent` so the Verifier can encrypt
  delivered payloads to the agent and route over SLIM when discovered via the SLIM
  profile (both fall back to legacy/HTTP when absent). Raises the attestation-fetch
  per-attempt timeout 8s→60s and reduces retries 2→1 for cold SLIM gateway sessions.
- **LangChain and OpenAI adapters** — now capture and report per-call LLM token
  usage. `wrapOpenAI` reports usage from non-streaming chat completions (including
  cached-input and reasoning tokens; streaming skipped); the LangChain adapter
  (TypeScript and Python `SpellguardChatModel`) emits usage read defensively across
  provider-specific shapes. Emission is fire-and-forget and fail-open — it never
  throws into the underlying LLM call.
- **`@spellguard/openclaw-plugin`** — renamed from `@openclaw/spellguard` (npm scope
  migration; update imports). Raises the default `before_dispatch` Verifier-evaluate
  timeout 5s→10s and adds a configurable `verifierTimeout` (ms) option. Adds an
  Apache-2.0 LICENSE.
- **mcp-guard** — renames the `--management-url` flag to `--base-url` and the
  `SPELLGUARD_MANAGEMENT_URL` env var to `SPELLGUARD_BASE_URL`; the value must
  include the `/v1` path prefix.
- Upgraded `@agntcy/slim-bindings` and the SLIM data-plane image to `2.0.0-alpha.1`.

### Fixed

- **Routing cycles (`@spellguard/client`)** — a receiving agent no longer
  auto-routes back to its immediate inbound sender; the sender id is carried through
  the hop-context store and excluded from auto-route targets, keeping the
  communication graph a DAG.
- **Bilateral response-leg policy gap (`@spellguard/verifier`)** — recipient outbound
  policies are now evaluated on bilateral responses (redaction, quarantine,
  obligation dispatch) instead of the response leg being hardcoded to allow; no
  behavior change for agents without outbound bindings.
- **SLIM gateway resilience (`@spellguard/gateway`)** — a wedge detector recycles a
  wedged bindings process via soft consecutive/decaying-window counters, and an
  exactly-once publish-phase retry transparently replaces a dead cached session
  instead of surfacing one-shot send failures.

## [0.0.2] - 2026-05-20

### Added

- `CODE_OF_CONDUCT.md` adopting the [Contributor Covenant 2.1][cc21] by
  reference, with `conduct@spellguard.ai` as the reporting channel.
  Linked from `CONTRIBUTING.md`.

[cc21]: https://www.contributor-covenant.org/version/2/1/code_of_conduct/

## [0.0.1] - 2026-05-18

Initial OSS export of the Spellguard subset: client middleware, Verifier
proxy server, cTLS, AMP, LangChain / OpenAI / OpenClaw adapters, policy
SDK and catalog, demo agents, and the cross-language Python ports.
