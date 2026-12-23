---
"@namzu/cli": major
---

**What breaks:** in the terminal, an approving key pressed just as a question appears is ignored, and `Ctrl+C` no longer stops background agents: press `Ctrl+X Ctrl+K` twice to stop them all, or `x` on a row. There is no setting for the old behaviour. Anything that answers a question the moment it appears has to wait first.

- A question that has just appeared (a tool permission, a plan, the folder trust screen, saving a skill, creating a scheduled job, the faster model for screen steps) ignores approving keys for 350 ms, and every further key pressed inside that time starts it again. If you are still typing when it appears, pause before you answer. Saying no is still immediate. The faster-model card starts on "Not now".
- `Ctrl+C` with something in the message box clears it, and `Up` brings it back. It does not count towards leaving.
- `Ctrl+C` stops no background agent, also not while you read an agent's transcript. The "press again to exit" reminder says how many agents leaving will end.
- `Ctrl+C` that stops a reply now keeps your waiting messages, held, where it used to drop them.
- The row after `Ctrl+X Ctrl+K` claims only the agents whose stop was confirmed.
- `Ctrl+C` keeps waiting messages in the order you sent them, and on the hook review screen leaves the app. A "No" that ends a reply also stops a command the reply had moved to the background.
- `Esc` closes an open menu or history search before it stops a command, and `/fork` typed in full is not replaced by a longer custom command.
