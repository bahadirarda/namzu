---
'@namzu/desktop': patch
---

While the model thinks, the live line says "Thinking" and then the time ("Thinking · 8s"), in a conversation and in a Pal chat. It no longer shows the thought's headline or first sentence there; the thought keeps its own row in the work behind the line. A background agent that works on beside the reply is named by its own row and no longer on this line. A model that reports no thinking shows "Working".

Also: a long tool call being written is no longer called "Still waiting for a reply" and ends the line that waits for the provider; a fallback keeps the thought of an earlier step; after a Stop, the reply to the edited message is not treated as stopped; and a file given back by a send that failed at once stays in the message box.
