---
'@namzu/desktop': patch
---

Restarting to update Desktop on Windows is faster and can no longer be interrupted by opening the app again. Once the new version has been unpacked in the background, Restart now (or a quit that installs it) hands the last step to a small helper that waits for Namzu to close, swaps the new copy in, shows a short "Updating Namzu..." window with a bar, and starts the new version; if the new version does not start, the previous one is put back. Opening Namzu while that happens shows "Namzu is updating and will open in a moment" instead of starting a second copy. If anything goes wrong, one line on the next start says what was kept. Nothing to do on your side; conversations and settings are never touched. Without the helper the installer updates as before.

The update now always runs the helper that ships with the new version, falling back to the installed helper and then to the installer, so an update can never end without a way to finish. The installer's own swap of an unpacked copy now works (it silently fell back to unpacking before).
