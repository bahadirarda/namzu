---
"@namzu/sdk": minor
"@namzu/cli": patch
---

The per-turn history lookup no longer holds the main request for seconds. The lookup plan has a 1.5 second limit (`EVIDENCE_PLAN_TIMEOUT_MS`, or `planningTimeoutMs` on the recall step, at most 10,000): past it the request is ended and the search uses the words of the question alone (the model is told earlier references were not resolved), with one `History lookup planning timed out` log line. New optional `resolveQueryModel` on the recall step and `model` on a preparation text request let a host run the plan on a small fast model of the turn's own provider; the CLI does so once the provider's small model is known. Nothing to change for existing callers; a host that wants the old unbounded wait sets `planningTimeoutMs: 10000`.
