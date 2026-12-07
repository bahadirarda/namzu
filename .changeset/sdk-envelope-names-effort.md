---
'@namzu/sdk': minor
---

`request_envelope` now carries the reasoning effort that was sent with the request (`effort`), so a session journal can confirm which level a request used. Additive: the field is absent when no effort was sent, journals written before it read as they did, and a new envelope is written when the effort changes (a level the model does not offer moved to the nearest one, or a forced action step's low effort), not only when the model, prompt or tools change. A host that counts envelopes per turn sees one more when the effort changes mid-turn.
