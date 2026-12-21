---
"@namzu/desktop": patch
---

When the service's safety check stops an action during a live voice session, the session now goes on, as in the live session: the action is dropped, nothing of it runs, and the control bar says a safety check stopped it. Before this, any check that did not allow the action, a second check starting during the first, or a check that never finished, ended the whole voice and screen session. A check that never finishes now ends without approving anything after 15 seconds, and an unknown outcome still ends the session.
