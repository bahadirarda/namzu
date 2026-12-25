---
'@namzu/cli': patch
---

For a program that drives `namzu acp`: a plugin switched for one conversation only is now decided before plugins start when that conversation is built again. One you switched off does not start again. One you switched on has its commands and skills, and if it no longer starts it stays off and says why while the conversation opens.
