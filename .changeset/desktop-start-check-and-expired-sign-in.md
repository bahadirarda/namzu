---
'@namzu/cli': patch
'@namzu/desktop': patch
---

Desktop reaches a usable screen much sooner after a restart: the engine's file check is remembered between runs (the full hash still runs after the first screen), the engine starts earlier, saved messages and the last provider list show at once, and a Claude sign-in that has expired on this computer is named as expired instead of "not set up".
