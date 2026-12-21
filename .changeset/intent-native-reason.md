---
"@namzu/desktop": patch
---

When the live voice model writes a pointer or keyboard action, such as a scroll or a click, as a text command instead of sending it as its own command, the desktop log now records that as its own content-free reason, apart from other text commands it could not read. Nothing about what the model sent is recorded.
