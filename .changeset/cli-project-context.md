---
"@namzu/cli": minor
---

New desktop host method `namzu/project/context`: the desktop app hands the engine a project's brief and helper agents choice. A project conversation then carries the brief in every request as request-only context, and agents it starts (Agent tool, teammates, workflow agents) default to the project's helper model and effort. The launch environment (`NAMZU_SUBAGENT_MODEL`, `NAMZU_EFFORT_LEVEL`) still wins. Additive: nothing changes for a host that does not call it.
