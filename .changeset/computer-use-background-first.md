---
'@namzu/sdk': minor
---

`computer_use` works from a window's controls and takes a picture last. A plain `screenshot` taken after the model has read a window with `ui_snapshot` now returns that window, not the person's whole screen, and says so; to keep the old behaviour (the whole display) pass `display_reason` with a short why. The tool description no longer tells the model to look at the screen before saying what state an application is in when the host can read controls. `WindowInfo` gains optional `controls` (`usable`, `few`, `none`) and `delivery` (`background`, `needs-foreground`, `read-only`), shown on each `list_windows` line, and the tool gains `usage()` with the counts of whole-screen pictures, window pictures, pointer actions and windows brought forward.
