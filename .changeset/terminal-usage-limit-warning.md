---
'@namzu/cli': minor
---

On a Claude subscription, the terminal now says by itself when a usage window is close to its limit. When a reply comes back with the vendor's warning, one line names the window, how much of it is used, when it resets and `/usage`. It is said once for each window and warning threshold, again after the window has reset, and never for an API key or a provider that reports no windows. Nothing is blocked and no extra request is made.
