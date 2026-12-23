---
'@namzu/cli': major
'@namzu/desktop': patch
---

**What breaks for a program that drives `namzu acp --desktop`:** `namzu/plugins/set_enabled` now saves the choice as well as applying it, so it holds for later conversations too, not for that session only. It fails, changing nothing, when the choice cannot be saved, so Namzu's settings files have to be writable. Its reply carries the same rows as `namzu/plugins/list`; a row the open conversation has not loaded carries `loaded: false`. `namzu/plugins/enable` also writes this computer's file for the folder when another file there would otherwise still decide.

A plugin switch in Namzu Desktop now means one thing wherever it is pressed: the choice is saved. Before, the switch in the message box's + menu held for that conversation only and was forgotten when the engine restarted. It now also applies to new conversations, and a plugin you turn on there stays on until you turn it off. Turning a plugin off on the Plugins page no longer asks first. A plugin installed for a project is switched in this computer's file for the folder, never in the file the project shares. The terminal app is unchanged.
