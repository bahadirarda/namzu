---
'@namzu/anthropic': minor
'@namzu/sdk': patch
---

Claude Opus 5.6 (`claude-opus-5-6`) and Claude Sonnet 5.6 (`claude-sonnet-5-6`) now have list prices, so a turn on them reports its cost and works under a money limit, and both are in the offline model list. Fast mode is refused for Claude Opus 5.6 before the request is sent, because the direct API does not offer it; a later Opus is no longer assumed to have fast mode.
