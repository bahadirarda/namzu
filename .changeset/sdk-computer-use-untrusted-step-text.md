---
"@namzu/sdk": patch
---

Computer use: a control name or read-back value quoted in a batch step line can no longer carry the untrusted-frame closing tag, and the result now says such quoted text is application content, not instructions. No input or output field changed; callers parsing step lines see one extra sentence when a step names a control.
