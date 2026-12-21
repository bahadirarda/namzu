---
"@namzu/desktop": patch
---

With Full access, a live voice session's own pointer now also appears where a pointer move on its own goes shows it. A request to turn the pointer (`computer.angle`) is now answered as not done, and the commands after it still run; before, a turn that arrived in parts ended the voice session with "Screen commands were out of sync".
