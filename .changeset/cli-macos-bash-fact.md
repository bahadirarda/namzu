---
'@namzu/cli': patch
---

On macOS, when commands run in `/bin/bash`, the environment facts now say it is bash 3.2 and name what it lacks (a heredoc inside a command substitution, associative arrays, case-changing expansions). Other hosts see no change.
