---
'@namzu/desktop': patch
---

Dropping files onto the window works while a conversation is still opening or a message is going out, and on the New conversation screen: the files wait and are added when it is ready. The drop overlay blurs only the conversation area and says "Drop to attach" in its middle. Attaching a file no longer holds the main process (the control-character scan, the drafts write and picture re-encoding were moved out of the way), and the diagnostic log records `ui_stalled` when the main process is held for a quarter of a second.
