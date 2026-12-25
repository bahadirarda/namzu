---
"@namzu/sdk": minor
---

The ACP `tool_call` update has a new optional `input` field: the arguments of a call to a connected server's (MCP) tool, on its first update, bounded in size and with secrets hidden. `toolInputForDisplay` is exported for hosts that show saved calls, and the saved presentation of such a call is built from the same bounded arguments. The finished view of such a tool no longer carries the untrusted-content frame the model reads. Nothing needs changing: the field is absent for every other tool, and a client that does not know it can ignore it.
