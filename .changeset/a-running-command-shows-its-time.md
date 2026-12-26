---
"@namzu/desktop": patch
---

A group of steps now says "Running" only while something in it still runs: once the last command ends and no subagent in it is working, it reads "Ran", also while the reply is still going on. A command that has run for ten seconds or longer shows its elapsed time in its row. A command that went to the background no longer says it "took" the time its call ran for.
