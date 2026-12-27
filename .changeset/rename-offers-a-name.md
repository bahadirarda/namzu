---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Empty the name field while renaming a conversation in its sidebar row or header and a name is suggested in its place; Tab writes it in, and nothing is saved until you save it. The engine answers a new `namzu/conversations/title/suggest` request for this, from the words you typed in the conversation, on the model that conversation uses.
