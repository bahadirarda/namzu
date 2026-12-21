---
"@namzu/desktop": patch
---

When a live voice session ends because the service sent a command type Namzu does not know, the session's diagnostics now say which kind it was (task finish, task dismiss, stop, confirm, or other), by a fixed name only and never the command's content. This tells whether the service sends the live service's other commands to Namzu before Namzu starts running them.
