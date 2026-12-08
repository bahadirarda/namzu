---
'@namzu/sdk': patch
'@namzu/cli': patch
---

A shell path with `..` after a wildcard (`ls ./*/../../x`) is now treated as outside the working folders and asks, instead of being folded as if the wildcard matched a plain folder. A command handed to `git` or `rg` through a word only known at run time (`git rebase -x $CMD`, `rg --pre "$P"`) now asks when it could reach a person-only command. Nothing to change for ordinary `git log`, `git diff`, `rg pattern` or `ls src/*/x.ts`.
