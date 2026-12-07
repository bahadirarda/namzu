---
'@namzu/sdk': minor
---

A shell check named by path (`./node_modules/.bin/vitest`, `/repo/node_modules/.bin/tsc`) is now recognised as a check, so a turn that ran it is no longer recorded as `unchecked`; a piped check reads its result from the runner's own summary (and tsc's `error TS` lines), and is recorded as masked when the output has none. In workflow scripts an unknown `agent()` option now fails the run at its first occurrence with an error naming it (it was only a log line), so a script that passed `subagent_type` and relied on it being ignored must use `agentType` or drop the option; `parallel()` also accepts the promises of `agent()` calls already started. A workflow whose agents all failed still ends `failed` and now keeps the script's `result` on the finish event and record. A write under the session's own `workflows/` folder in the Namzu home is no longer asked about as a protected path.
