---
"@namzu/sdk": minor
"@namzu/desktop": patch
---

`task_create` and `task_update` now report what they did as `ToolFacts` of a new kind, `task_change` (the change and the task's subject); `todo_write` reports it when the list is written empty. A host that switches over every facts kind meets one more.

In the desktop conversation the line for an earlier reply's task changes says what changed, such as "Completed task · Write the parser", and opens to one line for each change when there are several. A list written whole still reads "Updated tasks", and so does a conversation saved before this.
