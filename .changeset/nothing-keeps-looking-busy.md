---
'@namzu/cli': patch
---

The terminal no longer shows a reply as running, or carries its lines over, once it is over. A reply continued with Enter starts without the count of the one before it, and Esc stops it without a second row for the call it cut off. Esc now also works while the files and server resources a message names are still being read: nothing is sent and the message is back in the box. `/new`, `/resume` and a rewind no longer bring along the previous conversation's task list or the closing line of its background agents.
