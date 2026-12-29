---
"@namzu/cli": minor
"@namzu/desktop": patch
---

In a desktop conversation, a helper, teammate, project thread or workflow agent that loses the network now waits for it and goes on with what it had, as in the terminal. It gave up after about three minutes and was marked failed or paused, and a project thread stopped that way could not be continued. Its row reads "Waiting for the network". Stop and closing the app still end it at once, and a model server on this computer or the local network keeps its counted tries.

The desktop host's lists of live agents and of workflow agents have a new optional field, `waiting`, set to `"connection"` while a running agent has no network.
