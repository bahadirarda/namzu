---
'@namzu/desktop': patch
---

Subscription voice without screen sharing now reconnects by itself when its connection drops, as it
does with sharing. The microphone, your mute and the language are kept, the last things said go with
the new session, and Stop ends it during the wait. After six attempts it gives up. A session the
service refused or ended stays ended, and voice ends rather than go on under another ChatGPT sign-in
than the one it started with.
