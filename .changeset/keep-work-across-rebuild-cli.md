---
'@namzu/cli': patch
---

A background agent is no longer cut short when an open conversation would be built again after a sign-in or a settings change: the conversation waits until the agent has finished. Before, only a project's threads were waited for. Changing the model is now refused while any agent is at work, not only a thread.

Finished background commands and their output stay listed in Namzu Desktop after such a rebuild or a model change.
