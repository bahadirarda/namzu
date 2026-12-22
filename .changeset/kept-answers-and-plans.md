---
'@namzu/sdk': minor
'@namzu/cli': minor
---

The person's answers and plan decisions are kept as fields, so an application can show them again after a restart.

- New tool facts of kind `plan`: what was decided (`approved`, `kept-planning`, `handed-over`), the plan text as the person saw it, its SHA-256, the mode picked and any words typed. It is a record only; no permission mode is read back from it.
- `ask_user_question` now reports its questions also when they were skipped, declined or withdrawn, with the new outcome value `unanswered`. Code that switches over every `ToolFacts` kind or every question outcome needs the new cases.
- The stored history a desktop application reads keeps question and plan calls past the latest 100 calls (in `work.decisions`) and past a shortening of the conversation, and names what was asked (`asked`) when a question was never answered. Applications that predate these fields ignore them.
