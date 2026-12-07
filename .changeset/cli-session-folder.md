---
'@namzu/cli': minor
---

Desktop can tell the engine which of a project's folders one conversation works in (`namzu/project/session-folder`, an optional method; an application that never calls it changes nothing). The model then reads a short "Work folder:" block with that path in each request of that conversation, as background and never in the history, like the project goal. Nothing a caller does has to change.
