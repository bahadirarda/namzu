---
'@namzu/cli': minor
---

The activity notification Namzu sends the desktop app has two new values: `tool-input` (a tool call has begun to be written) and `attempt-dropped` (a fallback threw the attempt away). An older desktop app ignores them. A delegated agent's own steps are no longer reported as the conversation's.

Thoughts are reported as they happen: a thought Claude Code redacts now shows as a thought, without its data being read; Codex thought summaries are no longer repeated (each new piece was sent together with everything before it); and a Microsoft 365 reply that holds its answer back while tools are on ends the thought when the answer starts.
