---
'@namzu/cli': minor
---

Two additions for applications that run the engine. `namzu/folders/history` answers a saved conversation of another folder as `namzu/conversations/history` does in that folder, where that folder is trusted. `namzu/conversations/recent` answers the newest page of a very long conversation (a log of 32 MB or more), as its history will show it, from the end of its log, or null where the end does not hold all of that page and the whole log has to be read. Reading a long history takes less time as well: what each message says about rewinding is found in one walk of the log.
