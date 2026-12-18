---
"@namzu/computer-use": minor
"@namzu/desktop": patch
"@namzu/cli": patch
"@namzu/sdk": minor
---

On macOS, live voice sessions can insert short, unsent drafts into verified text fields and check the text after insertion. Apple Terminal message prompts require a separate preview. A changed target cancels insertion. Update the desktop app and Computer Use together. General terminal commands and Enter remain unavailable.

The virtual pointer now arrives before presses on visible window controls and Dock icons. Dock clicks check which application came forward without repeating the click.

Hosts can supply optional window previews and live draft targets. Session events can now carry a separate `panelDraftInserted` receipt for an insertion the host verified.
