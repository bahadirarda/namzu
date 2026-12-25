---
"@namzu/desktop": patch
---

A waiting message that was held back, because the reply before it was stopped or failed, now runs only when you run it. Before, it ran by itself after your next successful reply, and "Send now" took every earlier waiting message along with the one you picked.

- Held messages are marked "Paused". "Resume" under them releases them in order.
- "Send now" sends only the message you press it on.
- A message released this way uses the permission mode shown in the message box, not the one it was written under.
