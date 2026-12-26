---
'@namzu/desktop': patch
---

A long task handed to a delegated agent now has its history summarised, so it no longer ends in an error at the model's limit. When a fallback model takes over a reply, the context meter and the summary now use that model's window.
