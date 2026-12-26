---
'@namzu/cli': minor
'@namzu/desktop': patch
---

In the desktop app Namzu can read the end of the shell tab you have open, so you can ask it about an error without copying it over. It reads the tab you last had in front for the folder the conversation works in (its worktree when it has one), never a sign-in tab, another engine's tab or another project's, and it can only read: nothing is typed or run in your terminal. What looks like a key, token or password is cut out before the model sees it; text you select yourself is added as it is. In the transcript the read shows as "Read terminal", not as a command that was run. Conversations of Pals and computer sessions do not have it. Both the app and the engine need this version.
