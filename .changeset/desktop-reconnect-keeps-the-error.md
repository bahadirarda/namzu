---
"@namzu/desktop": patch
---

Reconnect after a failed project open no longer clears the error and leaves the screen unchanged: a reconnect that ends in the same failure keeps its text, the failed tab's project is shown with Try again, and a repeated failure says what to do next.
