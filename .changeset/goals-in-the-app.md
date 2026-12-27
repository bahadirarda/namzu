---
"@namzu/cli": minor
"@namzu/desktop": patch
---

The app can set and follow a conversation goal. Type `/goal` in the message box, or `/goal <objective>`, and Namzu keeps working toward it, one turn after another, until it is reached, stalls, or you pause, stop or clear it. A line above the box shows the goal with Pause or Resume, Edit and Clear. It is the same goal the terminal's `/goal` reads and writes, run by the same rules: a goal turn asks for the same permissions as any reply, and reopening a conversation does not restart its goal; the app asks whether to resume it.

A reply the app started itself (a goal's turn, or a report on work that finished) no longer offers to send your earlier message again: it was not the question that reply answered. A goal waits while a failed message of yours can still be tried again, and for a new conversation it follows the worktree switch.

Also in the terminal: stopping a goal's turn now ends the completion command it is running, instead of letting it run on.

For hosts of the desktop bridge: two new methods, `namzu/goal/get` and `namzu/goal/change`.
