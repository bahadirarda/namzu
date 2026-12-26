---
'@namzu/sdk': minor
---

A delegated agent that is continued after the program stopped, or its reply paused on a failure, in the middle of a set of tool calls now has the results of the calls that had finished. Before, it was told their outcome was unknown and checked again, or ran them again. A call with no recorded completion is still reported as unknown. `SessionLog.abandonTurn` takes a new option, `toolResults`: results written as the turn's last messages before it closes.
