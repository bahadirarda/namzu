---
'@namzu/sdk': minor
---

A single hook can be turned off without being detached. `PluginHookDefinition` has an optional `enabled()` asked each time its event fires, and `ShellHookOptions` an optional `enabled(event, entry)` that sets it. While it answers false the hook does not run and no `plugin_hook_executing` event names it. Absent, every hook runs as before. `listHooks()` marks one that is off with `off: true`, and an inline shell command of a skill waits for no answer from it.
