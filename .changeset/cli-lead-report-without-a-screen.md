---
"@namzu/cli": patch
---

A thread's or teammate's `send_message` to the lead is no longer refused when no terminal screen is attached (Desktop, `exec`, scheduled runs): the message is kept and handed to the first listener once, and the Desktop engine delivers it with the lead's next turn or starts one. The teammate and sub-agent `send_message` tools now save a readable label, and a finished call with no saved label no longer marks the whole saved history of a conversation as partial. Nothing needs changing on your side.
