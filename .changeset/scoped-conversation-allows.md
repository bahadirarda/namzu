---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The desktop app no longer offers "Allow for this conversation", which answered most later questions, deletions and commands included, with nothing on screen to say so or to undo it. A card now offers only what it names, such as commands starting with `git commit`, pages on one site, one connected tool, or all file edits (which switches the conversation to "Edit automatically"). What was allowed is listed in the conversation details with Remove, lasts until Namzu closes, and is never written to a settings file.

The engine adds `namzu/session/conversation-allows` and, on each permission request, what would cover a call. A desktop app with an older engine offers no standing yes; an older desktop app with this engine works as before. The terminal is unchanged.
