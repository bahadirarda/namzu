---
"@namzu/cli": patch
---

The instructions for the live voice model of Computer Use now explain each command result by its code. Before, they relied on wording that the desktop app no longer sends with a result.

- `execution_failed`: nothing ran. The model may take one different way, such as a task.
- `invalid_command`: the command could not run as it was sent, for example an unknown type, a text command the host could not read, a value out of range or a key that is already held. Nothing ran. The model changes the command, or sends the request once as a task.
- `stale_context`: the picture had moved on. Once the speaker has finished, the model sends the request again from the current picture.
- `user_input`: the person stopped the command. The model does not send it again unless they ask.

The rule that a command with no answer may already have taken effect is unchanged. The sentence about commands "reported as unsupported" is gone. With Full access, two hints that used to come with a result are now part of the instructions:

- If a click on a control that shows a name does not run, the model sends a select with that name.
- If a drag does not run, the model sends the request as a task, never as a click.

Only the instruction text changes. No exported API changes.
