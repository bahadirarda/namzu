---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A delegated agent that stopped because the service could not be reached or kept failing is now called paused, with the cause, instead of failed or still running. The conversation that started it is told that the work is partial and that a message to the agent continues it, and the message does: what the agent had done is kept, also after closing and reopening. A saved agent can be named by the id of the task that started it.

A paused agent is counted as paused, not failed, in agent summaries, stays paused after the conversation is reopened, reads "Paused subagent" on its row in the desktop app and is left out of its finished work (the list of live agents says why it paused in `pausedCause`). A paused teammate is reported to the lead as paused. An agent that worked in its own checkout is said to be impossible to continue, which was already true. Work given to a finished agent and then cut short is shown and named as unfinished.

A paused agent also stays paused where its ending used to read as a failure: on its desktop row after reopening, in the desktop app's line about finished background work, in a named workflow's summary, and on a teammate's row in the terminal. A project thread that stops this way is still recorded as failed, and the conversation is now told that it takes no more messages instead of being asked to send one. The engine's delegation facts have a new optional field, `paused`.
