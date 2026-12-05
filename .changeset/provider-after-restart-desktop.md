---
'@namzu/desktop': patch
---

After quitting and opening Namzu the chosen model stays usable: when the engine says a provider is not configured, Desktop asks it once to look for credentials again before showing the "not set up" banner, and a sign-in that could not be read is named as such.
