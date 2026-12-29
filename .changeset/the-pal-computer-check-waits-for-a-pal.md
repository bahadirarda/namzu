---
'@namzu/desktop': patch
---

On Windows the app no longer checks at every start what this PC needs for a Pal's computer. That check ran `reg`, `sc`, `wsl`, `wslc` and PowerShell, eight processes in all, and could take many seconds, also for someone with no Pal. It now runs when a Pal, the Pals page or an offer to start a Pal is on screen. A Start pressed while it is still running is carried out when the answer arrives, unless you press "Not now" or go somewhere else meanwhile. Until then the Pal panel does not ask you to get Docker.
