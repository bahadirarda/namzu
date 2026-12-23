---
'@namzu/cli': patch
---

Changing the reply language or reply style, or adding or removing a folder, no longer rewrites the system prompt. The model is told in a note in the conversation, once, and again only when something changed, so the next reply starts from what the provider already has.

- A folder that was taken away, and a language or style that was cleared, are said in words.
- A folder removed while a reply is running is withdrawn at that reply's next step.
- Why computer use could not start is a note too.
- A run with `--system-prompt` is not told the language, style or folders.
- A resumed turn now starts with the same system prompt as the turn it resumes.
