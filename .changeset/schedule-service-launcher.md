---
'@namzu/desktop': patch
'@namzu/cli': patch
---

The Windows task behind background runs no longer starts a hidden, encoded PowerShell, which security software blocks and Windows answered with access denied so no daemon ran. A Desktop install now runs `Namzu.exe --schedule-daemon`, a launcher the app handles before it opens anything; a command-line install uses `conhost.exe --headless`. A task made by an earlier version is registered again in the new form when Namzu starts, with the same name and triggers, and **Repair** uses it too. Nothing to change on your side.
