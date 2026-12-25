---
'@namzu/sdk': patch
---

A tool call whose block closed with no argument bytes no longer runs with all its defaults when the reply was then cut by the output limit, a content filter or a lost connection: it is reported as cut off, and nothing runs. A call that sends `{}`, and a no-argument call of a reply that finished normally, run as before; the latter now starts once the reply ends.

`RouterAgent` now honours `streamIdleCountsServiceEvents`, so a routing model that shows it is at work is not timed out and billed again.

After an MCP reconnection whose tool listing fails, `mcpToolset` and `MCPReconnectSupervisor` retry it with the reconnect backoff while the client stays connected, instead of keeping the old tools. `onReconnected` may therefore be called again after it rejected, and `onGaveUp` is also called when it never succeeded.
