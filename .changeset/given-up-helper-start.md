---
'@namzu/computer-use': minor
---

A start that is given up on Windows now stops the helper download and launches neither the computer driver nor the PowerShell fallback. `Win32Adapter.create`, `resolveCuaDriver` and `resolveManagedNativeHelper` take an optional `signal` for this.
