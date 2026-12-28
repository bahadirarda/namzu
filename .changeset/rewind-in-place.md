---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

Rewind a conversation in place, and undo it.

In the desktop app, "Restore conversation" now puts the message and its files back in the box and shows the conversation as it will stand. Nothing changes until you send: sending leaves the earlier message and everything after it out of the conversation, and a line marks the place with "Undo rewind" and "Redo rewind", also after a restart. Files are not touched unless you choose to restore them. It was a new conversation before; "Branch" still starts one. With an engine that cannot undo it, "Restore conversation" keeps opening a new conversation.

For code that uses the packages: a `replaces` prompt may set `rewind: true`, and the session log then records a `conversation_rewind` record beside the edit, marked ignorable so that older readers still read the log. The command line host offers `namzu/conversations/rewind-switch`. Its history rows say why a message cannot be rewound to (`rewindRefusal`), and the SDK exports `turnsLeftByRewinds` and `followCopiedHistory` for readers that work from records.
