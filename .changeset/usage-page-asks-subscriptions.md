---
"@namzu/cli": minor
"@namzu/desktop": patch
---

Settings > Usage in Desktop is no longer empty until a reply. The Desktop host now answers `namzu/limits/refresh` by asking each signed-in Anthropic and Codex subscription for its current usage (read-only requests, never a message; an answer is kept for a minute) and takes an optional `force: true` for the new Refresh button; the notice gains an optional `unavailable.reason` for an account whose usage cannot be read. Additions only: nothing to change when upgrading.
