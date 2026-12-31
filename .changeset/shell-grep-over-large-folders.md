---
"@namzu/sdk": major
---

A recursive `grep` in a `bash` command is answered by the bundled ripgrep, so a search over very many files ends in seconds instead of running into the command's time limit. Options, patterns, output and exit status are grep's. A call that cannot be answered equally still runs the `grep` on the machine: among others one with a class such as `[[:space:]]`, one with very many paths, and, where the locale is not UTF-8, a pattern that depends on what one letter is.

Such a search leaves out version-control folders and files that a `.gitignore` in the searched folders names, unless they are given as the path, and it reads a file only up to its first binary data; the tool's description says so. A file that cannot be read is reported in ripgrep's words. This applies on macOS and Linux outside a sandbox; a `grep` without `-r`, every other command and Windows are unchanged. A caller who relies on a recursive `grep` that also reads ignored files sets `NAMZU_NO_BUNDLED_RG=1`, which keeps the machine's own `grep` as before.
