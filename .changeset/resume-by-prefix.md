---
"@namzu/cli": minor
---

`namzu exec -r <value>` (and `-p -r`, and the interactive `namzu -r <value>`) now also accepts a unique conversation id prefix of at least eight characters, or an exact conversation title, from the current folder. A full id behaves as before. A prefix or title that matches several conversations, or none, exits 64 and lists up to ten candidates (id, title, last active) instead of resuming a guess; interactively, an ambiguous prefix opens the `/resume` picker filtered by it. Nothing breaks for existing callers.
