---
"@namzu/cli": minor
---

The terminal is told whether Namzu is working, waits for you (an approval, a question, a sign-in) or is done, through the program status sequence (OSC 7501), and iTerm2 also through its tab status. A terminal that reads it can say so on the tab without the window being opened. A reply that paused and will try again by itself counts as working; one that broke off or waits for you to continue it is reported as an error, not as done. Nothing is reported to a terminal that does not answer that it reads the sequence, and `NAMZU_DISABLE_TERMINAL_TITLE` turns it off with the tab title.
