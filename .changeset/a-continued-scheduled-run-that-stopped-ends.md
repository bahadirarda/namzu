---
'@namzu/cli': patch
'@namzu/desktop': patch
---

A scheduled run that was answered and continued in a terminal, and whose terminal then crashed or was killed, stayed waiting for good, and its conversation refused every new message. The scheduler now ends such a run as interrupted once nothing runs it; its messages stay.
