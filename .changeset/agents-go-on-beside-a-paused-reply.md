---
'@namzu/cli': patch
'@namzu/desktop': patch
---

Background agents are no longer cancelled when the reply beside them pauses or fails (server errors, overload, a lost network with a fallback model, a refused key). They go on working; the resumed reply, or your next message, gets their results. Stop still stops them, also while a paused reply waits to try again. In the desktop app, an agent or workflow that needs your yes after its reply has ended still asks you, also when the question was already open. Picking another model or signing in again ends the agents that were kept this way, as before. An agent that Namzu ends now says it was stopped by Namzu, not by you.
