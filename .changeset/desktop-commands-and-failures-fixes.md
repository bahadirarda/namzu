---
"@namzu/desktop": patch
"@namzu/cli": minor
"@namzu/sdk": minor
---

A command now runs only from a `/name` you typed, picked from the `/` list or started with "Try in chat". A line you pasted, recalled, restored or queued and then rewrote under another name is sent as text, and the app says so. Retry and "Send again" run a command only when the message they repeat ran one, and a message held while offline is not sent once you change it.

Also fixed: a plugin turned off for a conversation no longer lists or runs its commands, and an enabled plugin's skills are listed. "Try in chat" refuses when something else owns the name. A message naming a file that has gone stays in the box, also on retry. Quoted passages, excerpts and named files are no longer read as command arguments or as a workflow budget; the model receives them marked as pasted material, and the terminal shows them that way. A failed command no longer prints its shell lines or their output. A plugin's tool server that is still connecting is waited for before the reply, and one that dropped is connected again on Retry. `/compact` after a paused reply says what to do. "Switch model" works in a Pal conversation, "Quote" stays in its own pane, and an older authentication failure no longer names a key or sign-in it cannot know.

For hosts that embed the engine, all additions: the ACP `initialize` answer can carry `noHostFiles` (set by `namzu acp` when the sandbox workspace is `ephemeral`, so the app attaches copies), and `InlineShellError` has an optional `detail`.
