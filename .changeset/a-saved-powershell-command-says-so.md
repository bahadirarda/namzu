---
'@namzu/sdk': patch
---

`admitToolFacts` keeps `shell: 'powershell'` on a command's facts, so a host no longer draws a
PowerShell command as a POSIX one once its facts have been admitted.
