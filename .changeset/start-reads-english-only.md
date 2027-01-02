---
"@namzu/cli": patch
"@namzu/desktop": patch
---

The terminal and the app's engine read about 300 KB less code at every start: the error texts of the input checker in languages that were never used are no longer included. What is said about a wrong input is unchanged, word for word.
