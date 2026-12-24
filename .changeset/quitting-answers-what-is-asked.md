---
'@namzu/desktop': patch
---

Quitting while a window was still asking for something could break that window's page just before it closed. Such a request is now answered as refused instead of with an empty result.
