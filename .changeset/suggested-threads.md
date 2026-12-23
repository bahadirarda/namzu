---
'@namzu/sdk': minor
'@namzu/cli': major
'@namzu/desktop': patch
---

**Changed default:** in an application that shows each thread as it starts, such as Namzu Desktop, starting a thread no longer asks for its own approval in the Ask and accept-edits modes. What a thread then does is asked as before. To keep the approval, add `start_thread: ask` under `permissions` in your settings. Strict and plan modes, an `ask` or `deny` rule on `start_thread`, and the terminal are unchanged.

A project conversation can now suggest threads without starting them: the suggestion shows with a Start button on each, and one to start them all. Pressing sends your go as an ordinary message.

`@namzu/sdk` adds a `thread_suggestions` member to `ToolFacts`, sent over ACP and admitted by `admitToolFacts`. Code that switches over every `ToolFacts` kind needs a case for it. The CLI adds the read-only `suggest_threads` tool for project conversations of such applications.
