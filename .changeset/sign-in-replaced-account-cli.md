---
'@namzu/cli': minor
---

After signing in again from Namzu Desktop, an open conversation now answers under the new sign-in from its next message. Before, it could keep using the account it was opened with, including one borrowed from Claude Code or Codex. A reply that is running, and a conversation with work still going, keep what they have until that ends.

The engine request `namzu/providers/refresh` accepts an optional `signedIn: true`. Nothing has to change for callers that do not send it.
