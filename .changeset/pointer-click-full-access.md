---
"@namzu/desktop": patch
"@namzu/cli": patch
---

With Full access, a live voice session can now click a spot that has no readable name, such as an unlabeled icon or a point in a picture or canvas, the way the live session does: the model moves the pointer there and sends a left click, and the host clicks at that point with its own pointer and answers the command.

A click still waits a moment for a name. When a name follows, the named check runs as before. The click runs only inside the window the pointer is over. It is refused with a reason, and nothing is sent, when no move placed the pointer first, when keys are held, or when the control needs its visible name. A click whose outcome is unknown gets no answer, so it never invites a repeat. Without Full access nothing changes, and the model's instructions mention the click only in a Full access session.
