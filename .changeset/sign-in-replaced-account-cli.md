---
'@namzu/cli': minor
---

After you sign in again from Namzu Desktop, or from a program that drives `namzu acp`, an open conversation is rebuilt and answers under the new sign-in from your next message, side questions included. Before, it could keep using the account it was opened with, including one borrowed from Claude Code or Codex. A reply that is running keeps what it has. While work started under the earlier sign-in is still running, a new message is refused until that work ends or you stop it.

The engine request `namzu/providers/refresh` accepts an optional `signedIn: true`. Nothing has to change for callers that do not send it.
