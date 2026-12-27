---
'@namzu/desktop': patch
---

A waiting update can be told to go now. When the only things in the way are a reply, background work or a thread at work, the notice (in the sidebar and in Settings) says what "Restart now" stops, and the button ends it and restarts. It stops only what was named when you pressed it: anything new holds the restart again. It is not offered while something holds words or choices of yours: a permission request, typed text, unsaved edits, a terminal you used, a commit, a sign-in, a recording.

The notice after a failed update is shorter: its two buttons ("Close and update", "Restart") stand in one row and it no longer prints process numbers.

A running workflow now holds a restart as other background work does. Before, it left the count of background work unreadable, so a restart did not wait for it.
