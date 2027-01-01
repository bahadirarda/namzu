---
"@namzu/desktop": patch
---

Namzu opens a window when you start it again right after quitting. A start that came while the last Namzu was still finishing showed nothing and ended by itself about a minute later. It now waits for the last one to end and then opens, with the file you started it with. When a running Namzu does not answer at all, the question whether to end it is shown again.

When you quit, every window closes from view at once and the remaining work is done out of sight.
