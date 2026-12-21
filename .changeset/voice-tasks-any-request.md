---
"@namzu/cli": patch
"@namzu/desktop": patch
---

A spoken request such as "Turn on Wi-Fi", "Set the volume to 50%" or "Go back" no longer fails with "I couldn’t safely run that action." Tasks from the live voice model were checked against a fixed list of English and Turkish verbs, once in the app and once in the engine, and any other verb or language was refused. The voice model already decides what is a task, so the list is gone for live tasks. Every task still runs with the session's own permissions, and typed or dictated text outside a live session is treated as before.

A live task can now also name a website ("Open example.com in the browser") and hold emoji or scripts that need joining characters. Replies still show no links or emoji.

When the voice model puts a native command such as a click, a key or a scroll into a text command, it now runs as that command instead of being refused.
