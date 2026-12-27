---
'@namzu/cli': minor
---

`/cd <path>` moves the conversation to another folder and `/pwd` says which folder it is in. After
a move, relative paths, commands, project instructions, permissions, project settings and `/resume`
are the new folder's. The conversation is copied there and the original stays where it was. A folder
you have not trusted asks first, and saying no stays put. `/cd` is refused while a reply, command,
shell or agent is running. Bare `/cd` goes to your home folder. The permission mode you chose comes along where the
folder allows it, and so do the account the conversation runs on and the folders you added to it.
