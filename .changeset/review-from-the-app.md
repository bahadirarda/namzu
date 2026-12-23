---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A code review can be asked for from the app. `/review` in the message box, or "Review…" in the Changes view, offers the uncommitted changes, a branch or one commit, also on the new conversation screen; `/review` followed by your own words sends those words, with the lines and comments you added to the message. In the reply to such a review, a `file:line` link to a changed file, one removed or renamed since included, opens it in Changes on what was reviewed, at that line. In any reply, a name without an extension given with a line, such as `Dockerfile:12`, now links to the file when there is one.

`/review` in the terminal and in the app now asks for each place to be written as `path:line` in backticks. The host gains `namzu/project/review`, which returns the message a review sends or the reason there is nothing to review.
