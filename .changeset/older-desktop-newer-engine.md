---
'@namzu/cli': patch
'@namzu/desktop': patch
---

An older Namzu Desktop keeps working as it did with a newer engine. After it signs in, a conversation that was already open is built again at its next message, so it does not stay on the account before. Its plugin switch in the message box's + menu changes that conversation only and saves nothing. A new app saves the switch, and says it holds for this conversation only when the engine cannot save it.

For a program that drives `namzu acp --desktop`: `namzu/plugins/set_enabled` saves the choice only when the request says `save: true`; an engine that can save it answers its plugin lists with `saves: true`. `namzu/providers/refresh` rebuilds open conversations at their next message unless it says `signedIn: false`.
