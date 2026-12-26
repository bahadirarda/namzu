---
'@namzu/cli': minor
---

The terminal's `/` menu now lists the commands and skills you use first. Among
the commands that match what you typed, those used more often in your last 50
uses come before the others, on a bare `/` too; a name typed in full is still
first, and `/exit`, `/quit`, `/logout` and `/abandon` are never moved onto the row Enter
would run. The names are kept in `~/.namzu/command-usage.json`, shared by every
terminal. With `promptHistory: false` the file is neither read nor written and
the order follows the current run only. With no uses recorded the order is as
before.
