---
'@namzu/cli': patch
---

The agent that operates the screen for a conversation now compacts its context as the conversation
itself does, and not at all where compaction is off, so a long screen task no longer runs out of
context and forgets what it was doing.
