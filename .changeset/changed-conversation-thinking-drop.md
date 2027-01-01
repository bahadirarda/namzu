---
'@namzu/anthropic': patch
---

A long conversation on Claude Opus 5.6 or Sonnet 5.6 whose system prompt, tools or earlier messages changed is no longer stopped by the refused thinking block. On the Claude API the request is sent once more asking the service to drop the blocks that no longer fit (beta `thinking-binding-controls-2026-08-01`), which keeps the rest, and later requests of that conversation ask the same. Nothing new is sent to a compatible endpoint or another address.
