---
"@namzu/desktop": patch
---

Namzu no longer installs the background service by itself. When a task is first switched on and there is no service, it asks once whether tasks should also run while the app is closed; nothing is added to the computer unless you say yes, and a failed install says why. A service that is already installed stays as it is, and a switch you turned off stays off.
