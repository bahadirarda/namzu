---
'@namzu/sdk': patch
---

A read that started while the reply was still arriving could be run a second time when the model wrote its arguments with other spacing or escapes than the finished reply carries. It now runs once.
