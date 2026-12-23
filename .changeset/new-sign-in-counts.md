---
'@namzu/cli': major
'@namzu/desktop': patch
---

**What breaks:** a sign-in you made in Namzu is now the one Namzu uses, so if you also have one in Claude Code or Codex, the account in use can change when you upgrade. Before, the Claude or ChatGPT/Codex sign-in borrowed from Claude Code (file or macOS Keychain) or from Codex came first.

**To keep the borrowed account:** run `/logout claude` or `/logout codex` (or `namzu auth logout claude|codex`), which removes Namzu's own sign-in.

The terminal and Desktop share this rule. Two exceptions keep the borrowed sign-in first: a Namzu sign-in that has ended and cannot be renewed (including one whose renewal the service has refused; that shows once, and the next start uses the other sign-in), and Namzu Desktop's sign-in read from a WSL terminal. A refused Namzu sign-in no longer moves to another Claude Code session by itself; sign in again, or log out. An older Namzu sharing the same home still takes the borrowed sign-in first.

Also:

- After signing in, the conversation keeps its provider and model. It moves to the service you signed in to only when there is nothing usable, and saves that choice. One line says what happened, and an `/auth` account of that service stops being used.
- After `/logout`, a running session goes on with Claude Code's or Codex's sign-in where there is one.
- `/login claude` and `/login codex` start that sign-in.
- `l` also works where Namzu asks you to choose between sign-ins it found.
- A refused sign-in, key or helper key each say so and name what to do. A sign-in that cannot start or finish because ChatGPT or Claude is offline, slow, busy or refusing says which.
