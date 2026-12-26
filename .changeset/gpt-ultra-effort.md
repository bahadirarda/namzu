---
'@namzu/openai': patch
'@namzu/desktop': patch
---

With a ChatGPT sign-in, picking Ultra now works. The service is sent the level the account's model list names for Ultra, or else the highest level the model lists below it (`max` where it has it), and Ultra is still what you see. Ultra does not turn hypermode on.

A model whose list entry has a level Namzu does not know now offers all the levels it does know, instead of no effort menu at all.
