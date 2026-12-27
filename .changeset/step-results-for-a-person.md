---
'@namzu/sdk': minor
---

The view of a `browser`, `browser_act` or `computer_use` result that the ACP bridge sends to a host no longer carries the text meant for the model: the untrusted-content frames are removed (their content stays) and so are the sentences that tell the model which call to make next. What the model receives is unchanged. A browser result shown because the browser pane could not be used is saved and shown the same way. A hosted web search now says what it is looking for while it runs.

New: `ToolPresenter.holds(name)` says whether a tool of that name exists (optional for your own presenter), and `toolInputForDisplay` takes `{ unknownTool: true }` so a host can show what a call to a missing tool was asked, with secrets hidden.
