---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A turn can take the place of the last user message. `QueryParams.replaceFrom`
names that message; the turn then starts from the conversation before it, and
the replaced message and its replies leave the history while staying in the
session log. Files the replaced turn changed are not reverted. The ACP server
takes the same choice as `replaces` on `session/prompt` and says so with
`promptReplaces` when the host sets `supportsPromptReplaces`.

It is refused when newer work follows that message: a later message, a turn
the runtime opened itself, or a shortening of the conversation.

The log stores this as a `compaction` record with the strategy `edit`, so
earlier releases still read it. Also exported: `EDIT_COMPACTION_STRATEGY`,
`turnsReplacedByEdits`, `indexOfReplacedMessage`, `blockerOfReplacement` and the
types
`ReplacedUserMessage` and `AcpPromptReplaces`. Nothing changes for a caller
that does not pass them.

`ReplacedUserMessage.readThrough` (optional) also refuses the replacement when a turn or a shortening was written after the message was chosen. In Desktop, a very long message comes back whole when edited after a restart, or Edit says why it cannot, and sending an edited document never writes over a saved copy that was changed since.
