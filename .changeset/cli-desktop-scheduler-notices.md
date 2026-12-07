---
"@namzu/cli": patch
---

When Desktop runs the scheduler it sets `NAMZU_DESKTOP_NOTICES=1`, and the engine then skips its own system toast for a scheduled run, because Desktop shows the notice itself. Nothing changes for the terminal or the background service: leave the variable unset to keep the toast.
