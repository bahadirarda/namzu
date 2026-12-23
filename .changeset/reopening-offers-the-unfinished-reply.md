---
'@namzu/cli': minor
---

Opening a conversation whose last reply did not finish, because the program was closed, killed or crashed, or because the reply was paused on a service failure, now says so in one line and offers to go on: Enter (or a bare `/resume`) continues, Esc only takes the offer away, and a message starts a new reply. Nothing runs by itself. While the message box holds something, for example a message that was still waiting when the program closed, the line says how to go on without sending it; a message that had come back to the box stays saved while it is set aside with Ctrl+S.

A reply whose program is gone is continued from the whole saved conversation: tool calls made shortly before the end and anything you added while they ran are kept, a call that had recorded its result keeps it, and a call with no recorded result is marked as having an unknown outcome so that it is checked before being made again. The continued reply has only what was left of the first one's limits (model calls, tokens, time, cost); when one of them is used up nothing is continued, and a new message starts afresh. A reply paused on a service failure that you had added something to after its last saved step is continued the same way, so what you added is not lost.

Only the reply you were offered is continued: if the conversation went on meanwhile (in another window, say), nothing is continued and the conversation is redrawn as it is now. A scheduled run's cut reply is left to its task. `/resume` with an id, search words or a pull request opens that, without continuing the current reply first.
