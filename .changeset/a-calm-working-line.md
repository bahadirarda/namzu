---
'@namzu/cli': patch
'@namzu/desktop': patch
---

While a model works in silence the terminal now says `Working`, with the time and the token count, and no longer turns red or says "no reply for …": many models send nothing for minutes while they think. The desktop app says `Working` where it said "Waiting for the model reply", and after thirty quiet seconds "Still waiting for a reply". A connection that really stops sending is still ended after five minutes, and the screen says so.
