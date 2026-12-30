---
"@namzu/desktop": patch
---

Stop all in the Background tasks pane now asks before it stops anything. It is offered when two or more commands run, and development servers are no longer among them: they keep their own stop in the preview menu. A command that is already stopping is not counted or asked again.
