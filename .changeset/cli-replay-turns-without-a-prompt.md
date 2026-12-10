---
"@namzu/cli": patch
---

A project chat reopened after a relaunch keeps the work of every turn, including the opening and the turns that report a thread or a finished command: the saved history carries a hidden row for such a turn (`hidden: true`, no text) so its steps and duration come back, and a message said before a tool ran is read as commentary. A thread opened after a relaunch shows its own transcript instead of only its brief, because its record now keeps the id of its conversation; older records are matched by title when exactly one saved agent fits. A client that reads `namzu/conversations/history` should skip a row with `hidden: true` when it lists messages.
