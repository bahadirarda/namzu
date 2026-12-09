---
'@namzu/sdk': patch
---

A turn's request records now point at the turn's system prompt instead of repeating it when the prompt starts with a segment that has a rule of its own (the hand-back guidance), which was the case in every session with that segment on; a 50-turn session log shrinks by about 70 percent. Nothing breaks and nothing needs doing: logs that already hold the full text still read the same, and a reader that rebuilds a request finds the text in the turn's record as before.
