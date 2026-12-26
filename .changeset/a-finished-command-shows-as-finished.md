---
"@namzu/desktop": patch
---

A command's row now finishes when the command does. A program it left running, such as a server started with `&`, no longer keeps the row running until the time limit ends it as "Timed out", and a background task ends when its command ends. A command that starts with a long wait is no longer refused, and moves to the background at its time limit like any other.
