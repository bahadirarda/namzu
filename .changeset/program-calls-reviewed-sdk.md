---
"@namzu/sdk": minor
---

A tool that calls other tools can ask for those calls to be handled like the model's own.

- `context.dispatchTool(name, input, { review: true })` runs the call through the same rules, permission review, hooks, budgets and events as a call the model made, including a question to the person. Without `review`, a nested call that would need a question is still refused. The turn's outcome record, completion audit and `post_tool_batch` hooks see these calls too.
- `buildRunCodeTool` takes `reviewCalls` (its program's calls are reviewed as above, its time limit does not run while a call is being answered, and Stop still cancels it) and `callableTools` (the tools the program may call).
- `RunCodeOptions.excludeHostCallTime` keeps time spent in host calls out of the program's time limit.
- `LLMProvider.resolveToolMode` and the `ModelToolMode` type let a driver report that a model is built to write programs that call tools.

A nested question cannot be parked for later: a host that answers "pause" refuses that call and tells the model to make it directly. Nothing changes for code that does not pass these options.
