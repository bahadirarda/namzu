---
'@namzu/sdk': minor
---

`prepareStep` can set the reasoning effort and the inference speed of the request it prepares, with the new optional fields `effort` and `speed`. `null` sends none, a missing field keeps what the turn was configured with. Either may also be a function: it is called when the request is put together, after a message that arrived meanwhile has joined it. This lets a host apply a level a person changes while a turn is running, without ending the turn. A turn that sets neither sends the same requests as before.
