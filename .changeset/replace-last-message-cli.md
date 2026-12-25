---
'@namzu/cli': minor
---

`namzu acp` accepts a prompt that replaces the last message you sent and its
reply, and announces it with `promptReplaces`. The replaced version stays in
the conversation log and is left out of the history, the conversation title,
exports and restore points. It is refused for a message that is not your last,
one added while a reply was running, or one the conversation was shortened
after. Files changed by the replaced reply stay as they are. An older Namzu
still opens such a conversation, but may show less of its earlier tool activity,
and its export still includes the replaced message and its reply.
