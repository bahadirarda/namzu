---
'@namzu/cli': patch
---

A connector's change now reaches what is already open. At its next message a terminal conversation closes a connector that was removed, changed or switched off, and connects one that was added or turned on; a model change no longer starts a switched-off one, and `--mcp-config` entries stay in force. An uninstalled plugin's connector is closed. A queued reconnect or a waiting watch update is not acted on once its connector is switched off, removed or changed. A project's settings file, a profile in it, and a local and a project installation of one plugin each have their own switch. A plugin's connector whose name your settings or another plugin already use is listed and started under a numbered name. `namzu mcp test` reaches a plugin's connector behind an unused entry of your own.
