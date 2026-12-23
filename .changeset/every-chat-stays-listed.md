---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The desktop app lists every chat, however many there are. Before, chats beyond the first 20 saved folders dropped out of the sidebar after a restart, a new chat could be missing once its tab was closed, and past 256 chats and projects nothing of the app's state was saved. A chat nobody has open is now listed from what was saved and starts its engine when you open it; the one folder that chats of older versions shared still starts with the app. Past 200 chats and projects the saved state is kept in two files; an older app running beside this one sees the 200 it needs and leaves the rest alone.

The command line's desktop host answers two new methods, `namzu/folders/search` and `namzu/folders/markdown`, so the app can search and export chats in folders no engine was started in.
