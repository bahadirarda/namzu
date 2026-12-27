---
'@namzu/desktop': patch
'@namzu/cli': patch
---

Nine small fixes around things getting lost or stuck. An unsent message from the new conversation screen survives a reload, and an edit of a waiting message stays open when it could not be saved. Stop now ends a summary you started with `/compact` in the app. Read-aloud starts in your system's language with a matching voice instead of Turkish; a voice you chose is kept. A connector sign-in lock left behind by a crash is taken over, a `!cd` line now says the folder is unchanged, and "Archive inactive" reaches conversations older than the ones the list shows.
