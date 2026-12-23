---
'@namzu/sdk': major
'@namzu/cli': minor
---

**What breaks in the SDK types:** `ToolFacts` has three new kinds, `plan`, `thread` and `thread_suggestions`, and a `questions` outcome can also be `unanswered`. Code that switches over every kind or outcome needs the new cases.

The person's answers and plan decisions are kept as fields, so an application can show them again after a restart.

- New tool facts of kind `plan`: what was decided (`approved`, `kept-planning`, `handed-over`), the plan text the person saw (cut at 60,000 characters, marked `clipped`), the SHA-256 of the whole plan, the mode picked and any words typed (cut at 20,000). It is a record only; no permission mode is read back from it.
- `ask_user_question` now reports its questions also when they were skipped, declined or withdrawn, with the outcome `unanswered`.
- The history a desktop application is sent also carries up to 50 question and plan calls older than the latest 100 calls (in `work.decisions`) and up to 50 from before a shortening of the conversation, and names what was asked (`asked`) when a question was never answered. The session log itself keeps them all. Applications that predate these fields ignore them.
