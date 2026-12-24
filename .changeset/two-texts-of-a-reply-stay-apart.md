---
'@namzu/anthropic': patch
'@namzu/openai': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

Two texts of one reply no longer run together. Where a search, a tool call or a thought lay between
them, or they came from two messages, they are now separate paragraphs, while the reply arrives, after
it is reopened and when it is copied. No line is added where the sentence runs on or inside code.
