---
"@namzu/desktop": patch
---

Stop pressed right after sending now stops. Before, a Stop that arrived while the message was still being made ready (the conversation reopening, files being saved) was lost and the reply started anyway. The message is now marked "Not sent", its words and files come back to the message box, and waiting messages stay waiting.
