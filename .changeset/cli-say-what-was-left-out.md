---
'@namzu/cli': minor
---

You are now told when something the model is given was only partly read: an instructions file over 32,000 characters, a curated memory file (`MEMORY.md`, `USER.md`, `.namzu/MEMORY.md`) over 8,000 characters, or more stored memories than the index lists. The terminal prints one line for each when it starts, naming the file and how much was left out, and the Desktop app is sent the same lines with a conversation's first reply. Nothing appears under the limits.
