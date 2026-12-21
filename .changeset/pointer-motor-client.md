---
"@namzu/computer-use": patch
---

Adds an internal client for the pointer server protocol (version 106): its message codec, a strict parser for every server message, the step session, the player that turns rows into gestures, and a link that reconnects after a dropped connection. Nothing of it is exported yet, so no import, type or behaviour of the package changes.
