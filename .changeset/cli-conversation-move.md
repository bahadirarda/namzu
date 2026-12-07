---
'@namzu/cli': minor
---

New Desktop host method `namzu/conversations/move` (`sessionId`, `targetCwd`): it copies a conversation that is not running into another trusted project under a new id with the same name, then archives the original, and removes the copy again if the original cannot be archived. It refuses the same project, an untrusted target, a Pal, an open turn and running background work. Additive; nothing to change for existing callers.
