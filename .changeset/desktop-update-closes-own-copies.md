---
'@namzu/desktop': patch
---

Restart to update now closes Namzu's own other processes itself instead of stopping with "Another copy of Namzu is still open". Engines, scheduled runs and helpers left behind are ended even when the process that started them is gone. A real second copy of Namzu gets a "Close it and update" button, and if Windows does not let Namzu close it, the message says so and asks you to close it yourself. A scheduled task that was running is stopped and can be run again. A second launch of Namzu no longer waits for ever on its "not responding" question.
