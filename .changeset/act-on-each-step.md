---
"@namzu/cli": patch
---

Live Computer Use voice now acts on each step as soon as it is heard, instead of waiting for the whole goal. When someone names an app and then steps, the app opens at once and each later step is sent when it is heard, based on the current picture. The model is told that earlier commands may already have taken effect and must not be repeated blindly. It still waits for a fragment to become an instruction, and never guesses the rest of a sentence.
