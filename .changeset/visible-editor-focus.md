---
"@namzu/computer-use": minor
"@namzu/desktop": patch
"@namzu/cli": patch
---

On macOS, a spoken request to write in a visible editor can now move the virtual pointer, click once when needed, and verify the new caret before entering text. This applies to live Computer Use with Full Access. Terminal message drafts still require review and no draft is submitted.

The new `focusMacDraftAtPoint` API verifies the target before and after a pointer gesture without receiving the text to insert. A stamped Terminal preview can opt into literal insertion at an unchanged caret.
