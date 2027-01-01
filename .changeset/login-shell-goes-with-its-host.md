---
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A process that ends while it is still asking your login shell for its `PATH` now takes that shell with it, including when it ends by SIGINT, SIGTERM or SIGHUP. Before, a shell whose startup or exit hooks hung could stay running for hours.
