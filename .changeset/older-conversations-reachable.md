---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Older conversations stay reachable in the desktop sidebar. Recent conversations now counts only the rows it shows itself, starts with ten and has "Show more", and a project with more than 100 conversations offers "Show more" after its list, which lists the next hundred. A project's "Archive conversations" takes all of its conversations, not only the listed 100, and its count says so. For hosts of the CLI: `namzu/conversations/list` accepts `limit` and `moreRow`; without them it answers as before.
