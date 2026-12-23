---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A delegated agent that stopped because the service could not be reached or kept failing is now called paused, with the cause, instead of failed or still running. The conversation that started it is told that the work is partial and that a message to the agent continues it, and the message does: what the agent had done is kept, also after closing and reopening. A saved agent can be named by the id of the task that started it.
