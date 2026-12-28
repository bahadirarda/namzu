---
'@namzu/cli': minor
'@namzu/desktop': patch
---

`/review` now tries to refute each finding before it reports it, hands the findings over with `report_findings`, and takes a level (`low`, `medium`, `high`, `xhigh`, `max`), `--fix` to apply what it found, and `--comment` to post it on the branch's pull request with `gh`. In a trusted folder it follows the repository's `REVIEW.md`, at the root and in the folders above each changed file, as they are on the default branch, and says when one could not be followed. `namzu review` with a target sends the same. Instructions of your own are still sent first, as you wrote them, and are now followed by the same checking method, which changes and posts nothing unless a flag or your typed instructions ask for it. A level or a flag counts only when you typed it, not when it arrives in pasted text.
