---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The pull request number under the message box now opens a panel that lists the failing checks by name and the review comments that are not resolved, with their files and lines. Fix writes the ones you choose into the message box; the words other people wrote go in as a block of their own, marked to the model as material and still so after a restart, and nothing is sent, replied to or pushed. Such a message is sent from the app even where the terminal is chosen. A message that comes back to the box ahead of newer words keeps every quoted and pull request block marked. The panel closes when the branch changes, and comments already read are kept when reading further ones fails. "Open in browser" moved into the panel. It needs the GitHub command line tool, signed in, as the pull request chip already did.

New engine method: `namzu/project/pr-review`.
