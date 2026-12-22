---
'@namzu/cli': minor
---

`namzu acp` no longer refuses a conversation because a tool server did not answer, for a client that offers the `namzu/tool-servers` capability: the reply runs with what works, the client is told which servers are missing (`namzu/session/tool-servers`) and the model is told their tools are absent. Every other client, `namzu exec` and scheduled runs behave as before. A server that failed for an open conversation also shows as failed in the tool server list.
