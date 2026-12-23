# @spellguard/secret-scan

One source for Spellguard's secret patterns. The Verifier's `secrets` policy
type builds its categories from this table, and the coding-agent plugins run
the push scan from it. Design:
internal design notes.

| Entry point | What it holds |
|---|---|
| `@spellguard/secret-scan` | `SECRET_CATEGORIES`, the table, with the push scan's subset; `SECRET_SCAN_PATTERN_SET` and the known versions; `scanLine`; the result types and limits. It uses no Node API, so a Worker can import it. |
| `@spellguard/secret-scan/git` | `scanPush`, which lists the commits a `git push` would send and scans each commit's own added lines; `listOutgoingCommits`, `scanCommits` and the diff parser it uses. Node only. |

A result names a rule id and a file path, never the matched text, the line
or a line number.

When a pushed category's expression changes, give `SECRET_SCAN_PATTERN_SET`
a new version and digest and append them to `KNOWN_SECRET_SCAN_PATTERN_SETS`.
The unit tests in `tests/unit/secret-scan/` fail until you do.
