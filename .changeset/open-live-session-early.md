---
"@namzu/cli": patch
---

A live voice session on the shared screen now opens its conversation as soon as the session starts, instead of on its first command. A live selection or click has only a few seconds to act, and before this the first one of a session could spend them opening the conversation and be cancelled, which the app reported as the engine stopping by itself. A command that arrives while the conversation is still opening now waits for it instead of failing.
