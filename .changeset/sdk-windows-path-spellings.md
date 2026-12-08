---
'@namzu/sdk': patch
---

On Windows, a session folder reached through an 8.3 short name (for example `C:\Users\RUNNER~1`, common for a profile with a long name, a space or non-ASCII letters) no longer makes the shell's own working folder look outside the session: the shell, PowerShell, the file tools, the path review and the removal guard compare both sides by their real spelling. Nothing to change; other systems behave as before.
