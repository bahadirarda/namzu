---
'@namzu/desktop': patch
---

The built-in browser no longer keeps every page running. When more than 32 pages are alive off the screen, the ones you have not looked at longest are put to sleep and load again at the same address, with their Back and Forward list, when you show them. A page that is playing sound, loading, downloading, tied to a window it opened, used by the agent, or holding something you typed and have not sent is left running.
