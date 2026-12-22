---
'@namzu/desktop': patch
---

Computer Use bar on macOS:

- Words typed during a live voice session now go to that session and act as speech does, also while it works. What it had planned and not yet sent does not run. The lists of stop and correction words for typed text are gone: typing "stop" is a message like any other, and Escape or the stop button stops at once.
- The bar no longer shows a line for each step or asks you to repeat a request. It shows the model's name for its work, or "Working…". Refused or unconfirmed steps of a live session go to the voice model and the diagnostics only.
- A problem you have to act on stays until you dismiss it, with a button where there is something to do. A missing Accessibility permission is said before a Full access session starts.
- New shortcuts, both changeable and both can be turned off: Control+Option+B opens or hides the bar (during a live session it ends it), and Command+Shift+Period stops what the bar runs. The second is held only while the bar runs something. Neither is registered when macOS itself uses the keys.
- Escape on the keyboard now interrupts a live screen session in every permission mode, and two presses within a second end it.
- What you typed and did not send is still there when you open the bar again.
