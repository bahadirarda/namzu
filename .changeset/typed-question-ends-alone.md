---
"@namzu/desktop": patch
---

A typed question about the shared screen that gets no answer within 15 seconds, is interrupted, or is dismissed now ends only the question, and the voice and screen session goes on. Before this, it ended the whole session and the person had to start voice input again. An answer that arrives after the question ended is dropped: it is not shown, and nothing in it runs.
