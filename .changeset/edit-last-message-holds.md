---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

Editing the last message can no longer take newer work with it. The replacement is refused when a turn or a shortening was written after the message was chosen (`ReplacedUserMessage.readThrough`, new and optional), when Namzu went on by itself after that reply (a workflow or background report), or when a terminal has since sent the same words. A replaced first turn now stays out of exports in a project with instructions. In Desktop, a very long message comes back whole when edited after a restart (or Edit says why it cannot), and sending an edited document never writes over a saved copy that was changed since.
