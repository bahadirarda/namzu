---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Sub-agents, teammates, threads and workflow agents now retry a failed model call the way the main reply does (ten tries, starting a cut reply over) instead of three tries within a few seconds, after which the agent ended as failed. In the terminal, an agent that cannot reach its provider waits for the network like the reply itself: its row stays running, marked "waiting for the network", and it goes on from where it was when the connection returns. Once the next try begins, the mark is dropped. `namzu exec --wait-for-provider` lets its agents wait out of the same budget as the reply. The desktop app gets the ten tries, not the wait.
