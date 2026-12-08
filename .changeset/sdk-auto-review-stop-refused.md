---
"@namzu/sdk": minor
"@namzu/cli": patch
---

Auto mode no longer refuses every write and command when the review model rejects a request parameter. With an OpenAI main model the review model (gpt-5-nano) answered HTTP 400 "Unsupported parameter: 'stop'", so every check failed and the turn ended with no reply. The review request is now resent without the parameter the provider names (`stop`, `temperature`, `top_p`, `top_k`) and remembered for that model; other models still receive them as before. When a review cannot run for any provider error, `namzu exec` also prints one line, "auto mode could not run its safety review: <reason>", instead of ending silently. The review policy gains an optional `onClassifierCheckFailed` hook; nothing existing changes, so no action is needed.
