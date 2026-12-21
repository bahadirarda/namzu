---
"@namzu/cli": patch
---

A live input the engine refuses before sending anything now says so. When `namzu/computer/live-input` rejects a request (an invalid or expired input, a conversation that cannot use it, or a managed policy that disables bypass mode), the JSON-RPC error now carries `data.notSent: true`, the same mark a prompt that never reached its conversation already carries. The message and error code are unchanged.

A failure of the send itself was never a rejection: it is still answered as `{ status: 'uncertain' }`. So a client may treat a rejection with `notSent` as an input that did not run, and anything else, a lost connection among them, as one that may have gone out. The Namzu desktop app now does this: a live click or key refused this way is answered to the voice model as not run, and no longer leaves its older pictures marked as stale.
