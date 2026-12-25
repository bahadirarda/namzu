---
'@namzu/cli': minor
---

`/diff` now opens a scrollable screen with the whole change instead of printing a cut-off patch: every changed file, the contents of new files git does not track yet, and `n`/`p` to move between files. `/diff turn` (or Tab on that screen) shows what the latest reply changed, from the saved file history.

Very large files show their first 4 MiB and say how much is left out, and binary files are named. A read that fails or times out is reported; it no longer shows as a clean working tree. `/review` uses the same file list, so it no longer says there is nothing to review when the list could not be read.

A folder git cannot open is named instead of its new files going unmentioned; a change of line endings or of the final newline is labelled; `/diff turn` after a restart no longer shows an earlier reply's edits as the latest reply's; and a very large deletion opens and scrolls like any other. A very long changed line keeps both its old and new side and says how much is left out.
