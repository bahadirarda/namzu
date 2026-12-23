---
"@namzu/desktop": patch
"@namzu/cli": minor
"@namzu/sdk": minor
---

A command now runs only from a `/name` you typed, picked from the `/` list or started with "Try in a conversation". A line you pasted, recalled, restored or queued and then rewrote under another name is sent as text, and the app says so. Pasting over a command's name, or editing in front of a pasted one, never makes it run, also in a waiting message. Retry and "Send again" run a command only when the message they repeat ran one. "Send again" leaves the message in the box until it is accepted. A message held while offline is not sent by itself once its words, its files or whether it runs a command changes. "Try in a conversation" asks the conversation it opens whether the name still runs that skill.

Also fixed: a plugin's skill run by name in the app is guarded by the hooks it carries. In the app, a skill whose guard hooks could not be attached no longer pre-approves its `allowed-tools` for its own shell lines. A plugin that is turned off no longer lists or runs its commands, and an enabled plugin's skills are listed. "Try in a conversation" refuses when something else owns the name. A message naming a file that has gone stays in the box, also on retry. Quoted passages, excerpts and named files are no longer read as command arguments or as a workflow budget; the model receives them marked as pasted material, and the terminal shows them that way. A failed command no longer prints its shell lines or their output. A plugin's tool server that is still connecting is waited for before the reply, and one that dropped is connected again on Retry. `/compact` after a paused reply says what to do. "Switch model" works in a Pal conversation, "Quote" stays in its own pane, and an older authentication failure no longer names a key or sign-in it cannot know.

For hosts that embed the engine, all additions: the ACP `initialize` answer can carry `noHostFiles` (set by `namzu acp` when the sandbox workspace is `ephemeral`, so the app attaches copies), and `InlineShellError` has an optional `detail`.
