---
'@namzu/sdk': patch
---

On Windows, command output that is not UTF-8 is now read in the system's ANSI code page when that reads cleaner than the console's OEM page, so text from programs such as the Store Python stub keeps letters like the Turkish dotless i. Commands also run with `PYTHONIOENCODING=utf-8:surrogateescape` and `PYTHONUTF8=1` when you have not set them; set either yourself to keep your value. PowerShell output is switched to UTF-8 only in full language mode.
