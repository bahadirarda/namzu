---
'@namzu/cli': patch
'@namzu/desktop': patch
---

While a model works in silence the terminal now says `Working`, with the time and the token count, and the desktop app says `Working` where it said "Waiting for the model reply". The line no longer turns red and no longer says "no reply for …": many models send nothing for minutes while they think. A connection that really stops sending is still ended after five minutes, and then the screen says so.
