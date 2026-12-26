---
'@namzu/cli': minor
---

New command: `namzu review`. It reviews changes without opening the session and
prints the findings on stdout.

```
namzu review --uncommitted
namzu review --base main
namzu review --commit a1b2c3d
namzu review "look only at the error handling"
```

A target sends what `/review` sends for it; instructions are sent as they are
written (a lone `-` reads them from stdin, and nothing else is read from it).
Give one target or instructions, not both. The options and exit codes are those
of `namzu exec`, so like `exec` it needs a trusted folder (or `--trust`) and
runs under `exec`'s permission mode: pass `--permission-mode plan` to keep
the review read-only. With nothing to review it says so on stderr and
exits 0 without calling a model.

`review` is now a command name, so `namzu review` and `namzu -p review` no
longer send that one word as a message. To send it, write
`namzu -p -- review`.
