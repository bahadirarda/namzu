---
"@namzu/desktop": patch
---

When the engine ends a reply as stopped and nobody asked it to, the desktop log now keeps how it ended (for example `cancelled` or `aborted`) and the reason code the engine gave. Only lower-case code words are kept; any message text is dropped. Before, the log said only that such a stop happened.
