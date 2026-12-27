---
'@namzu/cli': patch
'@namzu/desktop': patch
---

The model and effort menus now show what the account in use has, not what the previous or the usual sign-in had.

- A conversation on a named account lists that account's models and reasoning levels, in the app and in the terminal. If that account cannot be read, the menu says so instead of showing the usual sign-in's list.
- After a key or sign-in changes in the app, the stored model lists are read again, and open menus drop what they showed for the old account.
