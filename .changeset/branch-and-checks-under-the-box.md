---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The line under the message box now names the project's branch, also when it has no pull request, and the pull request shows what GitHub says about it: checks running, passed or failed, and merge conflicts. Checks that ran on another commit than the one you have checked out are marked as not current, and an answer kept from before is marked as possibly out of date when GitHub cannot be reached. Fix writes a request into the box under whatever you have typed; nothing is sent, pushed or merged by itself. The terminal footer is unchanged.

For a program that drives `namzu acp --desktop`: the `namzu/project/pr` reply also carries `branch` and `unread`, and `pr` may carry `checks` and `conflicting`.

Every check GitHub lists counts, also two with the same workflow and job names, so where an earlier run of the same commit was cancelled no verdict is shown. A verdict is cleared as soon as you commit, a check that cannot be read for the network stops being polled after a few tries, and looking does not keep an idle project's engine awake.
