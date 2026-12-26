---
'@namzu/anthropic': patch
---

The chunk that closes a tool call now also says what goes back with it: the thinking blocks finished so far (`replayState`), or that the call stands alone (`toolCallEnd.standsAlone`). A reply ended after that call can then be sent back as it stood.
