---
"@namzu/computer-use": patch
"@namzu/sdk": patch
---

On a Mac, a press that an app answers late (for example because it opened a dialog) is now reported as possibly done, not as "nothing was sent, safe to try again". Nothing else is pressed after it in the same call, and the rest of a batch does not run; that now holds for a click of unsure delivery too. The same holds for toggles, steppers and set values, and when the screen helper does not answer in time after an action was asked of it. What is looked at afterwards is the window that was worked in, not the whole display.
