---
"@namzu/desktop": patch
---

When the service ends a live voice session in the ordinary way, because it expired or the server closed it, the control bar now says the voice session ended instead of reporting a lost connection, and the diagnostic log records it as a separate end. A protocol error or any other close still reads as a lost connection. Voice input still has to be started again; Namzu does not reconnect on its own.
