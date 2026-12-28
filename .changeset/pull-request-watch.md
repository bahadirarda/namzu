---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The pull request panel has two switches, both off until you turn them on. With **Auto-fix**, the app looks at the pull request in the background and sends the conversation each new failed check, merge conflict and review comment once, to fix and push under that conversation's own permission mode. Only comments from the repository's owners, members, collaborators and bots are sent, and they are quoted as other people's words. Stop, wherever you press or say it, pauses it until your next message there. It holds while the conversation works in another folder than the one it was turned on for, as after a move into a worktree, and turning it on in one conversation turns it off in another that had it on for the same pull request. With **Auto-archive on merge or close**, the conversation is archived once its pull request is merged or closed; the development servers it started are stopped first, unless other background work of it is still running. The Desktop host's pull request reading now marks who each review comment is from.
