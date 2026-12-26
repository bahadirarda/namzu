---
'@namzu/sdk': major
'@namzu/cli': major
---

In `accept-edits` mode (Edit automatically) a shell `mv` now asks first. A move or rename takes a file from where it was and can replace another file without a word, and until now it ran without a question when its paths were inside the project. `mkdir`, `touch`, `rm`, `rmdir`, `cp`, in-place `sed` and the edit tools run as before. An unattended run, where nobody can be asked, now refuses an `mv` it used to run.

`classify` mode no longer approves `mv` this way either: the call goes to the classifier. `mv` is gone from the exported `ACCEPT_EDITS_SHELL_COMMANDS`.

To keep the old behaviour, add the allow rule `Bash(mv *)`:

```yaml
permissions:
  allow: ["Bash(mv *)"]
```

The rule is not quite the old behaviour. It is not limited to paths inside the project, though the separate checks for protected files, and for outside paths where the host asks about them, still apply. It allows a line only when the line is made of moves: `mkdir out && mv a out/` is still asked about (or refused when nobody can be asked), so run the two as separate calls.
