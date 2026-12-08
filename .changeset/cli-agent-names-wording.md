---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Names the model gives workflows, agents and conversations read better. The `workflow` and `Agent` tool texts ask for a short verb-first description in the person's language, labels that are not numbered, and phase titles that name the work (`Review`, `Verify`). A conversation title no longer capitalises a file name or identifier at its start (`a.ts review`) and never carries the word `hypermode`. Desktop has a test that a running subagent row keeps its task name while the engine reports progress.
