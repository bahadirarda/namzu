---
'@namzu/cli': minor
---

The desktop host's context report now follows the settings: the window is the size in force, turning
automatic summarising off or setting a percent shows in the buffer and the threshold, and the usage
notices and reopened conversations use the same window. Where a size may be picked the report carries
`autoCompact.setting`, and the new method `namzu/session/set-auto-compact` keeps the pick for the
conversation's provider and model. A host without the method offers nothing new.
