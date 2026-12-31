---
'@namzu/cli': patch
---

The line that counts reads, searches and commands names the call that is still running. Before, when calls overlapped, it kept naming the one that started last, also after that one had ended. Opened with Ctrl+O, the group now shows the running call under the ones that ended.
