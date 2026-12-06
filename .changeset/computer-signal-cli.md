---
'@namzu/computer-use': minor
'@namzu/cli': minor
---

On Windows the computer-use adapter looks for a signed, pinned native helper when no `NAMZU_NATIVE_HELPER` is set, downloads it once with SHA-256 and publisher checks, and falls back to PowerShell with the reason when none can be had (none is published yet, so nothing changes today). `NAMZU_NATIVE_HELPER=off` keeps the helper out. New exports: `resolveManagedNativeHelper`, `nativeHelperAsset`, `NATIVE_HELPER_RELEASE`. The terminal gains the run-signal controller (start notification, pause bell and notice) and a title suffix; nothing you configured changes.
