---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

Searching conversations now finds what you typed yourself: your messages, the guidance you sent while a reply was running and your goals, not only replies and tool output. Nothing is re-indexed or rewritten; the words are read from the conversation logs, so an older Namzu running beside this one is unaffected. The first search after a start reads each conversation once and can take longer on a large history. Each search result now carries the conversation's name and date, so the desktop app lists it by name. What the agent's own search of past conversations returns is unchanged. The SDK now exports `readSteeringNote`, the inverse of `formatSteeringNote`.
