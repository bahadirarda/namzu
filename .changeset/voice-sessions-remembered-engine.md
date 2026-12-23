---
'@namzu/cli': minor
---

A live screen voice session can be told about earlier voice sessions: `namzu/computer/screen_voice`
takes an optional `recall` list and answers which ChatGPT sign-in the session runs under as
`account`. Only the record kept under that sign-in is passed on. An application that sends nothing
gets the same session as before.
