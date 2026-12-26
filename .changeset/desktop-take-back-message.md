---
"@namzu/desktop": patch
"@namzu/cli": minor
---

Pressing Esc or Stop before a reply has said or done anything now puts your message and its files back in the message box, and takes it out of the conversation. It only does so when the box is empty; once a word or an action has appeared, or you have started typing, Stop works as before. If the message cannot be taken back, the app says so and leaves it where it is.

The engine host has a new method for this, `namzu/conversations/take-back`, which removes the last message of a conversation from what the model is shown. An app talking to an older engine keeps the old Stop behaviour.
