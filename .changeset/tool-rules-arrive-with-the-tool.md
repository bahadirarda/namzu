---
'@namzu/sdk': minor
'@namzu/cli': patch
---

A tool's rules now arrive with the tool, so the first request of a session is smaller.

`@namzu/sdk` adds two options and changes no default: `createBrowserTools(host, { notes: { browser, browserAct } })` adds a host's own working rules to the two tool descriptions, and `buildAskUserQuestionTool({ description })` replaces the built-in description.

`@namzu/cli`: how to work the browser is said in the browser tools' descriptions, and the system prompt keeps only which way to read a page, who types passwords and what needs a yes. The rules of the question card, no passwords or secrets included, are in the question tool's description, and the advice on delegating is in the `Agent` tool's description. The rules of the history tools are sent only once something has left the conversation's context. The note about computer use is shorter.
