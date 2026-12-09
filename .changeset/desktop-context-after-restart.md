---
"@namzu/desktop": patch
---

A conversation shown right after a restart no longer makes the engine log "This conversation does not belong to this project" when its context usage is read before the engine has it again; the conversation is attached first, as every other read of it does. Nothing to do on your side.
