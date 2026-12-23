---
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A Stop is no longer lost when pressed right after Retry: the reply still being prepared is stopped (the ACP server keeps a `session/cancel` that arrives before a host request has started its turn). A dictated message is not sent when a Stop arrives while its model is still being chosen.
