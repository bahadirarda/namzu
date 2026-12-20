---
"@namzu/desktop": patch
"@namzu/cli": patch
---

The Computer Use bar now starts with Full access on, so it no longer asks before each action. A choice to turn it off is kept. Turning it back on still asks for confirmation.

When the voice model sends a command the app does not run, the app now reports it as unsupported right away. The model is told to send the request as a task instead, and that opening a website is a task. Before, the command was dropped silently and the model could answer that the action was unavailable.
