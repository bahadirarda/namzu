---
'@namzu/desktop': patch
---

While the model thinks, the live line now says "Thinking" after the time ("4s · Thinking", or "Thinking" alone in the first two seconds), in a conversation and in a Pal chat. The time is unchanged. The line no longer shows the thought's headline or first sentence in that place; the thought keeps its own row in the work behind the line. The word goes away when a tool call starts being written, when an attempt is thrown away and while a reply is being stopped, also after Send now or a Stop from the working pill. A background agent that works on beside the reply is named by its own row and no longer on this line. A model that reports no thinking shows the mark and the time, as before. Thread panels and agent panes show no such word.

Also: a long tool call being written is no longer called "Still waiting for a reply" and ends the line that waits for the provider; a fallback keeps the thought of an earlier step; after a Stop, the reply to the edited message is not treated as stopped; and a file given back by a send that failed at once stays in the message box.
