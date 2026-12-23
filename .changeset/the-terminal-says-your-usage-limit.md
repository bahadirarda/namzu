---
"@namzu/cli": minor
---

`/usage` shows how much of a signed-in subscription's 5-hour and weekly limits is used and when they reset, `/status` shows the same for the conversation's subscription, and a status line command now receives `rate_limits` once they are known. No message is sent to measure them, and a provider that reports no limits is said to report none. A command or skill of your own named `usage` keeps the name.
