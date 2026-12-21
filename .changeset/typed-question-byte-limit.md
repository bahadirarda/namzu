---
"@namzu/desktop": patch
---

A typed question for the shared screen longer than the service's 8192 UTF-8 bytes is now refused before it is sent, with a message to shorten it, and the session stays open. Before this, such a question, possible in scripts whose characters take several bytes, went to the service and could end the live session with an error.
