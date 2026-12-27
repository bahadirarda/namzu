---
'@namzu/cli': major
'@namzu/desktop': patch
---

**Changed default:** in the desktop control bar, a typed `Click "..."` or `In "App", click "..."` is no longer pressed without the model. It goes to the model like any other request, so the model can mark a press that sends, deletes or pays, in any language, and you are asked before it. Before, with Full access, only certain English or Turkish words on the control could raise that question.

This costs time: a typed click that ran on this computer alone now waits for the model to look, to press and to answer. Spoken commands of a live voice session are unchanged.
