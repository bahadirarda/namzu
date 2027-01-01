---
"@namzu/desktop": patch
---

At a start the conversation you had open no longer waits for its engine to be ready before it is read: the engine reads it first of all and the app shows it while the rest still loads. You notice it when an engine takes long to start, as the first one after an update does. What you send meanwhile goes once the project is connected, as before, and an older engine starts as it did.
