---
"@namzu/cli": patch
---

`/config <setting> <value>` and `namzu config set` now end with the reason a saved value is not the one in force: an environment variable (by name), a project file, the profile in use or your administrator. `NAMZU_EFFORT_LEVEL` is named for the reasoning-effort setting too, and a setting that a project file holds but Namzu never reads from a project is no longer reported as decided by the project.
