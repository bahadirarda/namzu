---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Each automatic permission check in Auto mode now leaves one log line when it ends, with how long it took, how much of that went on reaching its model, what it decided and which model that was, so a long wait can be explained afterwards. Stopping the turn while a check is still reaching its model now ends the check at once. The app keeps those figures in its diagnostics log. Neither holds the command or the conversation.
