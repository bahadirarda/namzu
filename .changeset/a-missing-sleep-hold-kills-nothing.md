---
'@namzu/cli': patch
---

A scheduled run on a computer where the program that holds off sleep cannot be started (a Linux without `systemd-inhibit`) no longer ends the processes around it. A run that returned at once sent the stop signal to its whole process group.
