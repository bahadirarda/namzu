---
"@namzu/computer-use": minor
"@namzu/desktop": patch
---

On macOS, Computer Use recognizes Terminal message prompts with a nonbreaking space. Callers of `readMacDraftBoundary` can opt into a guarded focus check for the first Terminal draft preview. Existing callers keep their current focus behavior.

Desktop provides more specific feedback when a draft cannot be verified. A standalone unrecognized command no longer ends a continuous voice session. Desktop discards it without acting.
