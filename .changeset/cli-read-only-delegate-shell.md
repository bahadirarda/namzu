---
"@namzu/cli": patch
---

The `explore` and `plan` sub-agents can now run commands that only read (a version check, `git log`), so they no longer report "could not determine" for a tool's version. Anything that changes state is refused with an error that names `general-purpose`, and never asks you. The `Agent` and workflow tool text say which type to pick, and a brief for `explore` or `plan` that reads like a change is flagged in the launch result.
