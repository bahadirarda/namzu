---
"@namzu/sdk": minor
"@namzu/cli": patch
---

New tool `todo_write` (also exported as `buildTodoWriteTool`): an agent keeps a checklist for an ordinary multi-step turn in one call, so the plan card in Desktop and the plan block in the terminal fill without plan mode or delegation. It is added by `buildTaskTools` for a list only one session uses, and nothing changes for a caller that already passes `runtimeToolOverrides` for the other task tools except that `todo_write` is a new key there. The built-in instructions now tell the model to write the list before the first step of work with three or more steps. The CLI offers it with the other planning tools.
