---
'@namzu/desktop': patch
'@namzu/cli': patch
---

The line at the top of a conversation saying that some model source is not available is gone. A
conversation speaks only when its own model cannot be reached, in a note above the message box that
names the case: a local program that cannot be reached, a sign-in that no longer works, a source that
is not connected, or the removed free models. A sign-in is offered only where signing in helps. A
program started or a sign-in made outside the app is picked up when you come back to it, or at the
next send.

A send, a retry, a review or a terminal run on a model that cannot answer is refused and keeps what
you typed, and a scheduled run whose service is missing does not go on with another model unless you
pick one. Words added to a reply in progress still go.

The notes about a replaced default model, a scheduled run that cannot go on and unconnected tool
servers moved from the top of the window to the same place. Opening a conversation shows a spinner
instead of a line of text, and what still stands at the top follows the width of the conversation.

The CLI no longer reports a replaced default for a scheduled run that goes on with its own model.
