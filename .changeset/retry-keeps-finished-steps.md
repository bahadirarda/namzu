---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Trying again after a reply ended in an error no longer risks doing finished work twice. When that reply had already run a step, the model is now told, for that attempt only, that what was done stays done and that a call with no result has to be checked before it is run again. The note is not shown and is not part of the conversation. The desktop app also drops the line that warned Try again would send the message again: it goes on from the saved conversation, and the button's tooltip now says so.
