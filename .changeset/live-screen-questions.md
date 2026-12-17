---
"@namzu/desktop": patch
"@namzu/cli": patch
"@namzu/computer-use": patch
---

On macOS, use **Ask about screen** during a live Subscription session to ask a typed question about the display already shared. The microphone stays on. Questions cannot run actions. A stalled partial response now ends the session so you can restart it.

The live bar checks a visible click as soon as it returns. If a control updates slowly, the bar can check again without clicking twice. Selecting a switch alone no longer counts as turning it on.
