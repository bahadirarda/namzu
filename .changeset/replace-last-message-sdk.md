---
'@namzu/sdk': minor
---

A turn can take the place of the last user message. `QueryParams.replaceFrom`
names that message; the turn then starts from the conversation before it, and
the replaced message and its replies leave the history while staying in the
session log. Files the replaced turn changed are not reverted. The ACP server
takes the same choice as `replaces` on `session/prompt` and says so with
`promptReplaces` when the host sets `supportsPromptReplaces`.

The log stores this as a `compaction` record with the strategy `edit`, so
earlier releases still read it. Also exported: `EDIT_COMPACTION_STRATEGY`,
`turnsReplacedByEdits`, `indexOfReplacedMessage` and the types
`ReplacedUserMessage` and `AcpPromptReplaces`. Nothing changes for a caller
that does not pass them.
