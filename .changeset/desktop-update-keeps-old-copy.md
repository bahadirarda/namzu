---
'@namzu/desktop': patch
---

Updating Desktop on Windows no longer removes the installed copy before the new one is in place. The installer keeps the old folder beside the new one until the new copy is complete, puts it back and starts it again if the update fails, and recovers it on the next run if the installer itself was stopped. Nothing to do on your side; conversations and settings are never touched. The new version is also unpacked quietly beside the installed one while you keep working, so Restart now only swaps it in, and a ready update shows as a quiet line at the top of the window instead of a dialog. Later installs it when you quit. If any step fails, your current version is kept and started again.
