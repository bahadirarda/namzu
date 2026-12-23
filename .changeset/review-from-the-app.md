---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A code review can be asked for from the app. `/review` in the message box, or "Review…" in the Changes view, offers the uncommitted changes, a branch or one commit; `/review` followed by your own words sends those words. In the reply to such a review, a `file:line` link to a changed file opens it in Changes on what was reviewed, at that line.

`/review` in the terminal and in the app now asks for each place to be written as `path:line`. The host gains `namzu/project/review`, which returns the message a review sends or the reason there is nothing to review.
