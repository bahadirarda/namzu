---
'@namzu/cli': minor
---

Opening a conversation whose last reply did not finish, because the program was closed, killed or crashed, or because the reply was paused on a service failure, now says so in one line and offers to go on: Enter (or a bare `/resume`) continues, Esc only takes the offer away, and a message starts a new reply. Nothing runs by itself. While the message box holds something, for example a message that was still waiting when the program closed, the line says how to go on without sending it.

A reply whose program is gone is continued from the whole saved conversation: tool calls made shortly before the end and anything you added while they ran are kept, and a call with no recorded result is marked as having an unknown outcome so that it is checked before being made again.

If the reply offered is no longer the last one (the conversation went on in another window, say), nothing is continued and the conversation is redrawn as it is now. `/resume` with an id, search words or a pull request opens that, without continuing the current reply first.
