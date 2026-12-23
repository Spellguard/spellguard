# @spellguard/claude-code-plugin

Spellguard's plugin for Claude Code. It tracks the git activity you do through
Claude Code (pushes, branch creates, PRs, commits), manages a Spellguard-issued,
repo-scoped git credential so your commits are attributable, and surfaces the
**deviation signal** when work is pushed *outside* Spellguard's credential. The
Codex equivalent is [`@spellguard/codex-plugin`](../codex-plugin/README.md); both
speak the same agent-control protocol.

## Prerequisites

- Claude Code (current version — uses the `/plugin` marketplace flow).
- Claude Code model authentication on the machine or in the container where
  Claude Code runs. Run `claude auth login`, or set `ANTHROPIC_API_KEY` for
  headless use. If you use a Claude subscription, run `claude setup-token` on
  a machine with a browser and set `CLAUDE_CODE_OAUTH_TOKEN` in the agent's
  environment. [Claude Code authentication](https://code.claude.com/docs/en/authentication)
- `git` ≥ 2.31. GitHub remotes transport over **HTTPS**; an SSH remote is
  rewritten to HTTPS automatically for the agent session, and only an
  unrewritable one (host alias / force-SSH rule) is refused — see
  [Using SSH git remotes](#using-ssh-git-remotes).

## Install

In Claude Code, run the two `/plugin` commands:

```
/plugin marketplace add Spellguard/spellguard
/plugin install spellguard@spellguard
```

- **Native module note:** finer commit↔edit *correlation* uses a native module
  (`better-sqlite3`) that isn't bundled into a marketplace install. When it's
  absent that one correlation is skipped (you'll see a single stderr note) —
  **all core tracking (pushes, branches, PRs, commits) and credential
  management work regardless.** For full fidelity, clone the repo and
  `pnpm install` before adding it as a local marketplace.

## Authenticate

In a Claude Code session:

```
/spellguard-setup
```

1. The skill prints a one-time setup URL and waits (up to 10 min).
2. Open it in your browser and **log in to the Spellguard dashboard as
   yourself**.
3. Name your agent and pick the repos to grant — this is the scope of repos
   Spellguard will manage credentials for and track activity on.
4. Complete the GitHub App install on those repos.
5. Setup leaves the credential daemon running, so the scoped GitHub token lands
   in `~/.config/spellguard/config.json` **automatically** the moment you finish
   the dashboard install — no session restart is needed for the credential to
   arrive. Git-credential protection for the session you ran setup in finishes
   wiring at the next session boundary (restart or `/clear`); any new session is
   fully wired from the start.

Config is written to `~/.config/spellguard/config.json` (mode 0600).

## Configuration

The plugin requires the `SPELLGUARD_BASE_URL` environment variable — set it to
your Spellguard console URL before running `/spellguard-setup` (or pass `--base-url` to
the setup command). There is no built-in default:

```bash
export SPELLGUARD_BASE_URL=https://your-spellguard-console.example.com
# …then run /spellguard-setup.
```

## What to expect once configured

| Hook | What it does |
|---|---|
| `SessionStart` | Validates your credential, injects the git credential helper (via `CLAUDE_ENV_FILE`) so in-scope `github.com` pushes use the Spellguard-issued scoped token, and spawns the background credential daemon. The helper is registered only for `https://github.com` and `https://gist.github.com`, and answers nothing for any other host. |
| `PreToolUse` (Bash) | On `git push` / branch-create / `gh pr create`: checks the credential isn't revoked, then emits a scope-filtered observation. Blocks a push it cannot attribute to a repository in bounded time, and any shell command longer than 128 KiB, which it does not read. |
| `PostToolUse` | On `git commit`: records the commit and emits a commit observation. |

Your activity shows up in the dashboard's **Activity** view, attributed to you.
Because in-scope commits route through the Spellguard credential, work pushed a
different way (your own credential, outside Claude Code) is flagged as a
**deviation** — that bypass visibility is the point of the platform.

## Scoping what's tracked

Only repos in your **granted scope** are observed — a personal repo you never
granted is never tracked. To narrow further (e.g. track only a subset, or add
explicit repos that are also in your granted scope), create
`~/.config/spellguard/observation.yaml`:

```yaml
allowlist:
  - owner: my-org
    repo: some-service
```

The allowlist only **narrows** the granted scope (intersection) — it can't add
repos your credential wasn't granted. With no file, all granted-scope repos are
tracked.

## When the dashboard terminates or revokes your agent

Terminating, disconnecting, or deleting the agent in the Spellguard dashboard
**propagates to this machine within seconds**: the running credential daemon
receives the revocation over its socket and marks the local credential revoked
(or does so on its next reconnect). After that:

- The next session's `SessionStart` surfaces a re-auth notice. Claude Code has
  no dedicated banner channel, so the hook relays it through the model, which
  leads its first reply with *"Spellguard: this credential has been revoked. Run
  `/spellguard-setup` to provision a new one."*
- Any `git` operation that needs the token fails closed, and the Spellguard
  credential helper prints the same actionable line to stderr (git surfaces
  helper stderr) — so a manual `git push` tells you exactly why it stopped and
  what to run.

A related state — *"your agent is no longer recognized by the server (HTTP
401/404)"* — appears when the stored credential points at an agent the server
no longer knows (revoked, or the environment was reset). In every case the fix
is the same: run `/spellguard-setup` to reconnect. (A transient network/server
blip shows a *"couldn't verify your credential … usually transient"* message
instead and does **not** require re-setup.) Re-authorizing re-binds the same
agent identity — only the secret rotates — so re-running setup never conflicts
with the agent's own name.

## Resetting or removing this machine — `/spellguard-reset`

To tear down Spellguard on a machine yourself, run:

```
/spellguard-reset
```

It deregisters the agent server-side (soft-delete), stops the credential daemon,
and deletes the local credential file. The next session then reads as cleanly
**unconfigured** — run `/spellguard-setup` to provision fresh. (Setup also probes
the stored identity server-side before offering its existing-credential menu, so
a stale local config never shows a menu for an agent that's already gone.)

## Using SSH git remotes

The plugin injects an **HTTPS** credential (a scoped token), so your git
operations must transport over HTTPS. **You do not have to do anything** — an
SSH GitHub remote (`git@github.com:…` or `ssh://git@github.com/…`) is rewritten
to HTTPS automatically, for this agent session only. SessionStart injects
`insteadOf` / `pushInsteadOf` rules alongside the credential helper, so git
transparently transports over HTTPS for the agent's git operations; your stored
remote, your `~/.gitconfig`, and your own shell's git are untouched. The rules
also out-specify a global force-SSH rule for the repo you are in, so fetch AND
push stay on HTTPS.

The session then continues normally and prints an info line naming the remote it
rewrote. Two cases still hard-stop with
*"Spellguard requires HTTPS git remotes"*:

- the rewrite is disabled (`SPELLGUARD_SSH_REWRITE=0|off|false|no`), or
- the remote is still SSH after the rewrite — an SSH host alias like
  `git@github-work:` that does not map to `github.com`, or a same-specificity
  force-SSH rule that the rewrite cannot out-specify.

In either case switch the remote:
`git remote set-url origin https://github.com/<owner>/<repo>.git`. A permanent
org-scoped rewrite
(`git config --global url."https://github.com/<org>/".insteadOf "git@github.com:<org>/"`)
also works and leaves personal SSH untouched.

See `src/lib/git-insteadof-rules.ts` for the exact four rules and the git
arbitration semantics they rely on.

## Grok Build, Oh My Pi and GitHub Copilot

This plugin is also the Spellguard plugin for Grok Build, Oh My Pi and GitHub
Copilot CLI. Set one up with `spellguard setup grok-build`, `spellguard setup
oh-my-pi` or `spellguard setup copilot`. Each gets its own agent and its own
config directory, `~/.config/spellguard/<grok-build|oh-my-pi|copilot>/`, so it
never reads the Claude Code agent's credentials.

- **Grok Build** loads the plugin from `.grok-plugin/plugin.json` or
  `.cursor-plugin/plugin.json` (the same file), which runs the hooks through
  `bin/hook-host grok_build`.
- **Copilot CLI** loads it from `.github/plugin/plugin.json`. `spellguard setup
  copilot` writes the hooks to `~/.copilot/hooks/spellguard.json`.
- **Oh My Pi** loads `~/.omp/agent/extensions/spellguard/index.js`, which
  `spellguard setup oh-my-pi` writes. It loads `omp/spellguard-extension.js`
  from the plugin checkout at `~/.omp/spellguard-plugin`.

None of the three has an env file like `CLAUDE_ENV_FILE`. So before a git or
gh command runs, the hook adds the Spellguard git settings at the front of it.
You'll see these lines in the command the agent runs. A push from a host that
names no directory must name its repository, as in `git -C /path push`.
Design: [internal design notes](../../internal design notes).

## Troubleshooting

- **"Spellguard requires HTTPS git remotes"** — the automatic SSH→HTTPS
  rewrite was disabled or could not take effect for this remote (the message
  names which). Switch your remote with
  `git remote set-url origin https://github.com/<owner>/<repo>.git`.
- **"CLAUDE_ENV_FILE not set"** — your Claude Code version didn't provide the
  per-session env file; update Claude Code.
- **"GitHub not yet connected"** — bootstrap completed but you haven't finished
  the dashboard GitHub App install; complete it and the daemon picks up the
  token automatically.

---

## Reference

| Export | Description |
|--------|-------------|
| `runSpellguardSetup` | `/spellguard-setup` skill — nonce bootstrap over the agent-control socket, writes config |
| `runSessionStart` | SessionStart hook — validates the credential, injects the git credential helper, spawns the daemon |
| `runPreToolUse` | PreToolUse — status-check probe (block on revoked/401/410) then scope-filtered observation |
| `observeGitOperation` | Core pipeline: canonicalize remote → scope check → build event → emit/queue |
| `detectGitOperation` | Stateless helper mapping `(toolName, args[])` → `'push' \| 'branch_create' \| 'pr_open' \| null` |

### GitHub App permissions

The required permission set lives in `src/lib/github-app-permissions.ts` as
`GITHUB_APP_REQUIRED_PERMISSIONS`: `contents` write, `pull_requests` write,
`issues` write, `metadata` read, `members` read, `administration` read. **This
constant is metadata only** — the App's effective permissions live at github.com
and must be updated there to match.
