---
'@namzu/desktop': patch
'@namzu/cli': minor
---

A conversation's sidebar row now shows how its pull request stands: open, draft, approved, changes
requested, merge conflicts, failed checks, merged or closed. A reply that runs `gh pr create` (or
another command that changes a pull request) in the app links the conversation to it, as the terminal
already did. It needs `gh` installed and signed in; without that the row shows nothing. The engine
host gains the `namzu/pull-requests/status` method and the `namzu/conversations/pull-request`
notification.
