---
'@namzu/cli': patch
---

With computer use switched on, the agent no longer says it is off. The Environment line used to treat "no computer_use in my tool list" as off, but the tool is deferred and not in the list; it now says a deferred `computer_use` means the switch is on and to load it with `search_tools`. No action needed.
