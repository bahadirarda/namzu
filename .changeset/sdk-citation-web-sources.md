---
'@namzu/sdk': major
---

**Breaking for code that switches exhaustively over `Citation["location"]["kind"]`:** a new `{ kind: 'web' }` location exists; add a `'web'` case. `Citation` can now describe a web page. New optional fields `sourceKind` (`'web' | 'document' | 'other'`), `url` (http or https only) and `title`, and a new `location` kind `{ kind: 'web' }` for a source that has no page or offset. Citations read before this change are unchanged (no `sourceKind` means a document). `message_completed` session events and the ACP `agent_message` update now carry the turn's `citations` when the model cited anything. If you switch exhaustively over `Citation['location']['kind']`, add a `'web'` case. The `web_fetch` description now asks the model to link pages inline or end with a "Sources:" list, not both.
