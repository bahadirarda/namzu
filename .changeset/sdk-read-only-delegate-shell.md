---
"@namzu/sdk": minor
---

Add `readOnlyDelegateToolset`, `readOnlyCallsOnly` and `readOnlyCallRefusal` for hosts that build a read-only delegate: the shell stays in the roster, and a call runs only when the tool says that call only reads; any other call is refused before review with text that names a general-purpose agent. `EXPLORE_AGENT_PROMPT` and `PLAN_AGENT_PROMPT` now allow commands that only read instead of saying the agent cannot run commands. The read-only command list also accepts `git --version`, `git version`, `go version` and `--version` for npm, pnpm, yarn, bun, deno, cargo, rustc, pip, ruby and tsc, so these run without a question. Nothing is removed; a host that keeps its own roster is unaffected.
