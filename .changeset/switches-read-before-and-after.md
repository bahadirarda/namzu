---
'@namzu/sdk': minor
'@namzu/computer-use': patch
'@namzu/desktop': patch
---

A switch or check box is no longer pressed back by mistake. A step that toggles one can say how it should stand (`value` "on" or "off"): it is read right before the press, and nothing is sent when it already stands that way. A switch that changes slowly is now read for about a second after the press, without pressing again, so the result says how it ended up. `UiSnapshotOptions` gains `offStates`, which asks a host to mark a switch that is off as `unchecked`.
