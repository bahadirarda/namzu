---
'@namzu/computer-use': minor
'@namzu/cli': minor
---

Escape (an aborted call) now stops a computer-use action that is still running on the PowerShell, macOS and Linux routes: the host answers at once and says the action may have been sent, instead of waiting for the driver to return. The new optional `Adapter.cancelsInFlight` marks an adapter that stops its own in-flight work (the cua-driver one); a custom adapter that leaves it unset gets the new host-side stop, and a caller that relied on a call outliving an abort should set it. The terminal app now shows the run-wide "Using your computer · Esc to stop" row, the title and a bell with one notice when a run is held for the person's own use, and says the hold in plain words ("Paused: you are using ... Going on when you stop."); `exec`, `-p` and `exec --json` write the same lines to stderr unless `computerUse.screenSignal` is false or `--quiet` is set.
