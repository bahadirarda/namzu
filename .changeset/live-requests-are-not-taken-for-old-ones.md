---
"@namzu/desktop": patch
---

Live voice no longer drops a new request as part of an earlier moment. No stop or failed step holds commands for longer than two seconds, your next spoken or typed request ends that wait at once, and a step of an earlier request that fails late no longer holds the newer one. A loud sound alone no longer ends the wait. Once something for your newer request has arrived, or you have typed it, an earlier step that fails afterwards does not hold it back, also where that request waited for its turn.
