---
'@namzu/cli': minor
---

A saved reply's sources now reach the Desktop app: the history request returns each assistant row's `citations` (at most 40, passages cut to 400 characters, http(s) addresses only). The `--prior-messages` input and the Markdown export accept and show web citations (`location.kind: "web"`, with `url`, `title`, `sourceKind`); nothing to change for existing callers.
