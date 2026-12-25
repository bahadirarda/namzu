---
'@namzu/cli': major
---

**What breaks for a program that drives `namzu acp`:** changing an open conversation's model is now refused while any agent is at work in it, not only a project's thread. Wait for the agent to finish, or stop it, then change the model.

A background agent is no longer cut short when an open conversation would be built again after a sign-in or a settings change: the conversation waits until the agent has finished. Before, only a project's threads were waited for.

Finished background commands and their output stay listed in Namzu Desktop after such a rebuild or a model change.
