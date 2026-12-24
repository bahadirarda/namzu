---
'@namzu/cli': patch
---

A reply that is continued, from a pause or after Namzu was closed in the middle, now gets what a new reply gets. In the terminal, the desktop app, headless runs and scheduled runs:

- A long standalone `sleep` is refused again, and background commands, monitors and workflows are offered again.
- Your effort, fast mode and hypermode apply, and messages you type while it runs reach it. In the terminal the plan and the "Worked for" line are printed at its end.
- A `user_prompt_submit` hook is not run again for the same message, and is never handed Namzu's note that a reply was cut off. Memory is searched with what you asked.
- The `/restore` point keeps your words as its name, and changed project instructions are read.
