---
"@namzu/desktop": patch
"@namzu/cli": minor
"@namzu/sdk": minor
---

In the desktop app, `/` now also lists your own commands and skills, and sending `/name arguments` runs one, by the same files, precedence, hooks and permission rules as in the terminal. Before, the line went to the model as plain text. Picking a row only writes the line; a long paste stays text; a command that cannot run is refused with the reason and your draft is kept. The conversation shows the line you sent, and the model reads the command's instructions after it. `/compact` summarises the conversation on request.

For hosts that embed the engine: `session/prompt` takes an optional `command` (the typed line `prompt` starts with), announced as `promptCommands`; a `UserMessage` can carry `commandText`, which only the model request and the summary read. Both are additions: an older app sends no `command`, and an older engine that opens a conversation with `commandText` shows the typed line and does not send the instructions again. New methods: `namzu/commands/list` and `namzu/conversations/compact`.

A command runs only from a `/name` you typed, picked from the list or started with "Try in a conversation", which refuses a name something else owns. A line you pasted, recalled, restored or queued and then rewrote under another name is sent as text, and the app says so. Retry and "Send again" run a command only when the message they repeat ran one. Quoted passages, excerpts and named files are never read as a command's arguments. A plugin's skill run by name is guarded by the hooks it carries, a turned-off plugin lists and runs nothing, and a failed command does not print its shell lines or their output.

For hosts, also optional: the ACP `initialize` answer can carry `noHostFiles` (set when the sandbox workspace is `ephemeral`, so the app attaches copies), and `InlineShellError` has a `detail`.
