---
'@namzu/cli': patch
---

A table that a reply wraps in a ```` ```markdown ```` or ```` ```md ```` block is now drawn as a table in the terminal, not as raw pipes. A block of either kind with no table in it, and every other code block, is still shown as code. While the reply is still arriving the block stays code until it closes.
