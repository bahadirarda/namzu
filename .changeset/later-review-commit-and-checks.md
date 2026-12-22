---
'@namzu/cli': patch
---

Commit changes in Namzu Desktop now refuses a ticked rename when another file has taken the old name and is not ticked too. Before, that file went into the commit without having been chosen.

Pull request checks no longer let a later workflow run hide an earlier check with the same workflow and job names: two separate workflows can share both, so a failure could be reported as passed. Every check GitHub lists now counts, so where an earlier run of the same commit was cancelled, no verdict is shown instead of "passed".
