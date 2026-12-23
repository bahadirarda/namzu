---
"@namzu/cli": patch
---

A tool server turned off while a terminal conversation is open is now closed at that conversation's next message, and comes back when it is turned on again. Before, the open conversation kept its tools until it was started again.
