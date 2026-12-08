---
'@namzu/cli': patch
---

A command line that writes a file, stages or commits it and prints an exit status (`printf 'a\n' > notes.txt && git add notes.txt && git commit -F - <<'EOF' … EOF; echo "exit=$?"`) no longer needs a person's yes in auto mode when it never names the CLI. `echo` and `printf` only print, and `git add`, `rm`, `mv`, `diff`, `status`, `commit`, `log` and `show` only read or record a file the line wrote. A written file that is then run, sourced or handed to `xargs`, `env` or `eval`, a hook or filter file, a git option that names a program, and a substitution in printed text are still asked about. Nothing to change on your side.
