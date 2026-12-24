---
'@namzu/cli': patch
'@namzu/desktop': patch
---

**In the terminal, a paused reply that you continued (Enter, `/resume` or an automatic try) never asked you anything.** In the default permission mode, edits and commands that need your approval ran without it, and a question from the model got no answer. A continued reply now asks like any other reply.

A continued reply now has what a new reply has, and keeps what it was begun with, in the terminal, the desktop app, headless runs and scheduled runs:

- Your effort, fast mode and hypermode apply, messages you type while it runs reach it, and background commands, monitors and workflows are offered. A long standalone `sleep` is refused.
- It keeps its time, spend, token and response size limits, its auto-continue and Stop-hook limits, a Pal's reasoning limit and the text hooks added. Your `turn_start`, `user_prompt_submit` and `subagent_start` hooks are not run again when a paused reply is continued. Changed project instructions are read.
- A message delivered during the reply, and a tool call waiting for approval, stay in the history.
- In the terminal, the plan and a "Worked for" line for the whole reply are printed at its end.
- Enter after a pause goes on from the saved step, also after file, task-list and background tools. A paused reply under a spend limit can be continued. Messages queued behind it run once it has continued, also if the first try failed.
- `namzu drain` continues a reply under the permission mode and tool list it was running with, not in auto mode. When that mode has since been turned off (`permissions.disableAutoMode`, `disableBypassMode`, or bypass as root), only preapproved calls run; when the conversation's log cannot be read, or another turn starts as the pass begins, the pass stops with exit code 1. Replies recorded before this upgrade are still continued as before.
- A scheduled run continued in a terminal keeps the job's rules, mode and tools, also through further pauses and for its agents, and follows a permission change made while it runs. A terminal leaves a reply the scheduler is still working on to the scheduler. Opening a conversation in plan mode no longer answers or declines a waiting run.
- In the desktop app, Retry keeps the model Auto chose and a narrowed tool set, and is still offered after a restart. It updates usage, context and the title, and does not repeat a notice about finished background work.

A reply whose tools leave out `web_search` no longer uses the model service's own web search. This applies to new replies too.
