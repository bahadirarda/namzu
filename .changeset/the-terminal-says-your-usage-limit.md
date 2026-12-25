---
"@namzu/cli": minor
"@namzu/desktop": patch
---

`/usage` shows how much of a signed-in subscription's 5-hour and weekly limits is used and when they reset, `/status` shows the same for the conversation's subscription, and a status line command receives `rate_limits` once they are known. A conversation on a second account is shown that account's limits, with the usual sign-in listed apart. A read that fails says so beside the last numbers, in the terminal and on the app's Usage page; the terminal adds their time, and the app does once they are more than a few minutes old. `/usage` is yours alone: the model cannot run it, and a `/status` it runs carries no account readings. No message is sent to measure anything, and a provider that reports no limits is said to report none. A command or skill of your own named `usage` keeps the name.
