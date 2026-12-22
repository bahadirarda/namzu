---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, without Full access, an action you allow on a card now runs. The click or key that answered
the card was read as you using the computer, so the allowed action was refused and asked for again.
That one press is now left out. Anything else you do while the card is up, Escape included, still stops
the action, and an answer that no person gave changes nothing.

`@namzu/computer-use` adds `SubprocessComputerUseHost.noteAnswer()`. A host that shows its own
approval prompt inside `duringInterventionPrompt` calls it when a person answers, before the answer
reaches the prompt.
