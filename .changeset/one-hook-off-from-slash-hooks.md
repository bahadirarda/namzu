---
'@namzu/cli': minor
---

`/hooks` is now a list of every hook with a mark saying whether it is on. Space (or Enter) turns the chosen one off or on: a hook of your own (from your config, a skill or an agent file) or one a plugin ships stays off after a restart (the record is `hooks-off.json` in the Namzu home), and a hook from the folder's files is answered the way `namzu hooks off` and `namzu hooks approve` answer it. A folder's new or changed hook is marked `[!]` and is still approved as before. The managed file's hooks cannot be turned off. A command the model runs still gets the text listing.
