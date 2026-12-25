---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The desktop app lists every conversation, however many there are. Before, conversations beyond the first 20 saved folders dropped out of the sidebar after a restart, a new conversation could be missing once its tab was closed, and past 256 conversations and projects nothing of the app's state was saved. A conversation nobody has open is now listed from what was saved and starts its engine when you open it; the one folder that conversations of older versions shared still starts with the app. Past 200 conversations and projects the saved state is kept in two files.

The command line's desktop host answers two new methods, `namzu/folders/search` and `namzu/folders/markdown`, so the app can search and export conversations in folders no engine was started in.
