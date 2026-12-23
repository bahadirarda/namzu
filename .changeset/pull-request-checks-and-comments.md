---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The pull request number under the message box now opens a panel that lists the failing checks by name and the review comments that are not resolved, with their files and lines. Fix writes the ones you choose into the message box; the words other people wrote go in marked as pasted material, and nothing is sent, replied to or pushed. "Open in browser" moved into the panel. It needs the GitHub command line tool, signed in, as the pull request chip already did.

New engine method: `namzu/project/pr-review`.
