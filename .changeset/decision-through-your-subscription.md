---
"@namzu/decision": minor
"@namzu/cli": minor
---

Quick decisions can now run through the ChatGPT plan you are signed in with, with no extra key and nothing to download. `@namzu/decision` adds a `subscription` provider that takes an injected `complete(request)` (the package still holds no credential) and asks a small model for a strict JSON answer; the questions of one moment about the same text travel as one call. An answer now says how far it can be trusted: the `calibrated` field of an answer is `'logprobs'`, `'self-reported'` or `false` (absent still means measured by a decision service), so a caller that tested `calibrated === false` keeps working, and one that treated any other value as measured should check for `'self-reported'`.

In the CLI, `decision: { provider: subscription, route: codex }` connects the plan (optional `model`, and `maxCallsPerSession`, default 60). A saved connection wins, then a signed-in subscription (the one your chat model already runs on first), then an OpenRouter key, then this computer, then off. When the plan is the one your chat already uses it connects without asking, with `memory` only recording; otherwise it asks once. Only `notify`, `skill`, `goal` and auto routing act on a named confidence, and only when the model says it is sure; `memory` acts on measured probabilities only and `pick` never asks a subscription. A 429 or a spent plan limit pauses decisions for the session, quietly. To keep the old behaviour do nothing: nothing connects unless you answer the offer or add the block.
