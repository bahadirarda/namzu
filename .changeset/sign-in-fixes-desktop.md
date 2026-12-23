---
'@namzu/desktop': patch
---

Fixes to signing in:

- An open conversation uses the new account after Sign in again.
- "Use a code instead" pressed just as the browser came back keeps that sign-in.
- After a browser sign-in fails or expires, the code is still offered, also on the card in a conversation.
- A browser that takes long to open no longer holds back the sign-in controls or quitting.
- "Sign in again" stays after a successful sign-in, and an earlier "Key not accepted" is cleared.
- The model list updates when a sign-in finishes after its controls were folded away.
- When no browser could be opened, the ChatGPT address is shown beside the code.
