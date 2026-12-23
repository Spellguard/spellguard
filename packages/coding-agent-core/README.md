# @spellguard/coding-agent-core

The framework-neutral half of the Spellguard coding-agent plugins. The Claude
Code plugin (`packages/claude-code-plugin`) and the Codex plugin
(`packages/codex-plugin`) both bundle it; it is not published on its own.

It holds the code that behaves the same whichever agent is running:

- `lib/edit-store`, `lib/sqlite-backend`: the local edit store
  (`~/.spellguard/edits.db`) every agent writes its edits to.
- `lib/diff-overlap`: line attribution, matching a commit's added lines against
  an agent's recorded edits.
- `lib/git-command-parser`, `lib/github-command-target`, `lib/shell-tool`: what
  a shell command runs and which GitHub repository it writes to, for the push
  gate and for attribution.
- `lib/bash-edit-capture`, `lib/bash-command-timing`, `hooks/post-tool-use-edit`:
  capturing the files a tool call wrote.
- `lib/commit-observation-emitter`, `lib/observation-emitter`,
  `lib/observation-pipeline`, `lib/observation-scope`, `lib/scope-cache`: the
  commit and push observations sent to Spellguard.
- `monitors/commit-watcher`: the `.git/logs/HEAD` watcher the credential daemon
  runs.

What each framework does differently (its hook output shape, its credential
handlers, its config directory, its setup and reset commands) stays in that
framework's plugin.

Import modules by path, for example
`import { openEditStore } from '@spellguard/coding-agent-core/lib/edit-store'`.
The package exports its TypeScript source; each plugin's build bundles it.
