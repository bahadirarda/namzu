---
'@namzu/cli': patch
'@namzu/desktop': patch
---

Repairs to committing, pull request checks, notices, menus and Quick Entry.

Commit changes now refuses when the branch or its last commit changed while the box was open, when a file became part of a rename, and when a ticked name overlaps a staged one (before anything is sent to the model). It offers no commit while files have conflicts, leaves a file that you staged for removal but kept in the folder to a terminal, and takes new files out of the index again when a hook refuses. The box has a Check again button and shows the end of a long hook report.

Pull request checks: jobs of one run that share a name no longer hide each other's failure, a verdict is cleared as soon as you commit, a network failure is no longer asked twice and stops being polled after a few tries, and looking no longer keeps an idle project's engine awake.

Notices: a conversation behind a maximised pane notifies, turning a kind of notification down withdraws what was waiting, a scheduled run that asks is told once, and a reply's words are not shown on a locked screen.

Quick Entry keeps a message that could not be sent, with its files, until you send or discard it, and never moves it to another project unasked. A message with files goes from Desktop even when new conversations open in a terminal.

Also: Add folder no longer throws away a half-filled new project form, Go to file no longer takes the keys from an answer you are typing, a plugin switch shows the saved value, and the Mac menu keeps Back and Forward greyed out and works with no window open.

For a program that drives `namzu acp --desktop`: `namzu/project/commit-preview` also returns `head` and `keptUntracked`, and `namzu/project/commit` accepts `head`.
