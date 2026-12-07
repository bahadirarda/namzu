---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Scheduled tasks: turning on "Also run tasks when Namzu is closed" while Desktop is open keeps the task (the waiting daemon now reports itself in its own file, and a failure names a plain reason); "Set up manually" runs on the model new conversations use, even with a subscription sign-in and no saved preferences, and adds a Model row and a Once frequency; opening a scheduled run continues on the model it ran on, and when that service is signed out the follow-up is blocked with a sign-in line instead of going to another service. Nothing to change on your side.
