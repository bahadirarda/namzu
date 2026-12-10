---
"@namzu/cli": patch
---

A project thread keeps running when the chat turn that started it ends (a wake turn that finishes, a Stop on the chat's reply) in hosts with nobody at a terminal, such as Desktop; before, it was cut off and read "Stopped before it finished". The engine also lists a project's saved threads, and reads a finished one's brief and result, before any conversation is open after a restart. Nothing needs changing on your side.
