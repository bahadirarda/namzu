---
'@namzu/sdk': patch
'@namzu/cli': patch
---

The model is asked to close with a few plain sentences instead of a report: no headings such as "Summary" or "Evidence", no list of what it read or ran, no quoted output, no signature. The working rules in the SDK no longer ask for failing output and `path:line` in every reply, only when the person asks about code or a check. Nothing to change on your side; a host that wants the old report style can say so in its own system prompt.
