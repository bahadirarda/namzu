---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A project conversation can now suggest threads without starting them: the suggestion shows with a Start button on each, and one to start them all. Pressing sends your go as an ordinary message.

Starting a thread no longer asks for its own approval in such an application, in the Ask and accept-edits modes: what a thread then does is asked as before. Strict and plan modes, an `ask` or `deny` rule on `start_thread`, and the terminal are unchanged.

`@namzu/sdk` adds a `thread_suggestions` member to `ToolFacts`, sent over ACP and admitted by `admitToolFacts`. Code that switches over every `ToolFacts` kind needs a case for it. The CLI adds the read-only `suggest_threads` tool for project conversations of such an application.
