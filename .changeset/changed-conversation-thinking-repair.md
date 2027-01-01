---
'@namzu/sdk': patch
---

A request refused because thinking from earlier turns no longer matches what came before it ("the block is bound to a different conversation") is sent again without that thinking only. The thinking setting stays as it was, and what the model thinks afterwards is sent back as usual, including through a turn whose tool calls are still open. If that is refused the same way again in the same run, no thinking is sent for the rest of the run.
