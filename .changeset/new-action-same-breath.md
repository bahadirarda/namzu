---
"@namzu/desktop": patch
---

With Full access, the Computer Use bar now runs each new action asked for while the person keeps talking. Before, one stretch of speech allowed one action only. A second request in the same breath, such as "open Edge… now click Search", was dropped without an answer, because the bar counted both as one utterance.

A new command now runs on that utterance only when its action differs from every action that already ran on it. An exact repeat is still refused. The utterance also stays spent once its action was:

- interrupted
- lost with the picture
- refused
- held for approval
- answered as a typed question
