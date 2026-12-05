---
'@namzu/cli': patch
---

A stored Claude, ChatGPT or key sign-in is no longer reported as "not configured" after a restart because one read of its file failed. Credential files are read again when another process holds them, the engine repeats a provider discovery that missed a provider a request names, and a stored sign-in that cannot be read says "could not be read right now" instead of "not set up". Nothing to change on your side.
