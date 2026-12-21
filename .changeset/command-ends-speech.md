---
"@namzu/desktop": patch
"@namzu/cli": patch
---

With Full access, the Computer Use bar now runs a voice command as soon as it arrives. Before, a command that came while the bar's own microphone meter still heard sound was refused or held. The meter wants about 100 ms of quiet, and the server usually decides that the person has finished before that. As a result, most requests failed or ran only after a second try, seconds later. Now a command from the session counts as the end of the request it answers. The bar still refuses a command when:

- the picture has gone stale
- the request was already acted on
- a typed question is pending
- the bar is reviewing actions after an unanswered request

The model no longer tells the person that a request was skipped. It sends the request again.
