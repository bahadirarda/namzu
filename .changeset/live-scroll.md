---
"@namzu/desktop": patch
"@namzu/cli": patch
---

A live voice session now scrolls the way the live session reads a scroll. The horizontal distance may be left out and is then zero; before, a scroll without it was refused as invalid. The model's instructions now say which way a scroll goes (a negative distance shows what is further down) and that repeated scrolls in the same place need no new move.

The desktop log now records, without any content, what became of each native key, scroll and click from the voice model: refused before input by the app or by the helper, sent, or possibly sent. It also records a command that could not be read. Before, these commands left no trace in the log.
