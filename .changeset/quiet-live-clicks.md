---
"@namzu/desktop": patch
---

In a live voice session, a click that went out or text that was typed and read back no longer leaves a line such as "Click sent." or "Draft inserted. Nothing was sent." in the bar. The pointer shows where the click went and the screen shows what it did. Refusals, uncertain clicks, questions and answers are still shown, and the voice model still gets every result.

A click that the voice model sends while you are still speaking now runs. It was refused because it was tied to a finished utterance; it is now tied only to the picture it was placed on, and is still refused when that picture is gone, was resized or is older than the last action. A named click that began after you finished speaking is no longer dropped because you started to speak again.
