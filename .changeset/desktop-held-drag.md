---
'@namzu/desktop': patch
---

In live screen sharing, a button held for a drag now stays held while the model looks closer or
writes an answer, instead of being lifted with nothing dropped. When the engine has to lift it
because the drag turned into the system's drag-and-drop, or was cut short, the model is told so. A step of a drag that the voice service takes back also lifts the button.
