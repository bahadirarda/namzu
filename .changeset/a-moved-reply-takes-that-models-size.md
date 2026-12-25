---
'@namzu/sdk': minor
'@namzu/cli': patch
---

`query()` takes `compactionConfigForModel`, asked for the compaction settings of the model a step
runs on, so a `prepareStep` stage that moves a turn to another model can move its settings too. The
terminal uses it: after `/model` during a reply, the size picked for the first model no longer holds
for the second.
