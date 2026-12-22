---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Follow-up fixes to the approval of a folder's hooks and tool servers, and to `!` commands and the stop key in the terminal.

Approvals:

- Approving a tool server name no longer lets a different command under the same name start. One approval id can no longer stand for two servers, and an ambiguous selection is refused.
- A card that asks about a hook or server in a running conversation starts on "Not now", and ignores approving keys for a moment after it appears. A number key only moves to its row there; Enter confirms, so a remembered number cannot approve.
- A project skill found during a conversation, and a change to a skill or agent file, are asked about like any other change. Turning off one informational hook no longer disables the approved hooks beside it.
- Desktop's trust dialog lists the tool servers a folder can start.
- A folder whose settings did not change is not asked about again after the upgrade.

Terminal:

- The output of a `!` command stays with the conversation it was run in, also when you switch away or quit, and goes to the model ahead of your next message there, including one sent while a reply runs.
- A `!` command run before the first message saves the conversation without asking the model anything, so it is listed under `/resume`, can be resumed, and keeps the output.
- Two terminals open on one conversation no longer overwrite each other's unsent command output.
- Several characters that arrive at once, as a paste does in a terminal without bracketed paste, stay text even when they start with `!`.
- A message refused because Desktop is working in the conversation comes back to the message box instead of being sent later.
- `Ctrl+C` keeps waiting messages in the order you sent them. A "No" that ends a reply also stops a command the reply had moved to the background.
- `Esc` closes an open menu or history search before it stops a command. `/fork` typed in full is not replaced by a longer custom command.
- `Ctrl+C` on the hook review screen leaves the app. A startup command you take back stays a command.
- Running `!` before the first message no longer counts as resuming a conversation.
- Typing `# ` or pasting a line that starts with `!` says once that it is sent as text.
