---
'@namzu/sdk': patch
---

`checkPythonRuntime` answers `ok: false` when it cannot make its temporary folder; before, it rejected.
