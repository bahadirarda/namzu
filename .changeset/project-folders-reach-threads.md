---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A project's further folders now reach its threads and other helper agents, which are also told about
them. A folder added to a project arrives in open conversations with their next reply, and one taken
away leaves at once, also for work already running. Approval cards no longer call a file in one of
these folders outside the project, show the change to it, and the schedule tool counts them too.

The terminal's helper agents now reach the folders added with `/add dir` or `--add-dir` as well.

SDK: `QueryAgentConfig` takes `additionalDirectories`, passed to each run.
