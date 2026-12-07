---
"@namzu/sdk": minor
---

A checklist now survives compaction, and a workflow whose agents all fail no longer reads as "nothing found". The summary a compaction writes ends with a `### Checklist` section listing the `todo_write` steps as `N. [status] step`; a host that compacts on its own passes them as the new optional `checklist` on `CompactNowInput`. `todo_write` returns the saved list in its result and reports unchanged steps again, so a host's panel is whole after a new request. A workflow with two or more agents, all of which failed, now finishes as `failed` with the reasons (it was `completed` with an empty result), and a structured answer written after a lead-in sentence is read from its last fenced block or last JSON object. Nothing to change in callers; a script that relied on a fully failed run being `completed` should check `status`.
