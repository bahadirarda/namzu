---
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A Stop now stops in four places where it could be lost. A spoken stop given while a safety check is open is heard. When an input fails during live voice, later input that was planned on it having worked no longer runs, and the model looks at the screen again first. Stop pressed right after Retry, or right after a spoken click, stops the reply that was still being prepared (the engine's ACP server now keeps a `session/cancel` that arrives before a host request has started its turn). A dictated message is not sent when a Stop arrives while its model is still being chosen.
