---
"@namzu/desktop": patch
---

A project with a very big settings folder (a file over 64 MB, or tens of thousands of files) was asked about again right after every "Trust", so it could not be used. It is now asked about once, and again only when something in it changes. Past 64 MB or 4,000 files, a file is compared by its size and its times instead of its content; commands, agents and each skill's `SKILL.md` have as much room again to themselves. The app also reads back its own record of folders that hold very many settings files, which it ignored after a restart. A project whose settings folder was already that big is asked about once more after this update.
