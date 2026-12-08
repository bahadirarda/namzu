---
'@namzu/cli': patch
---

A `deny` or `ask` written for a file (`read(.env)`, `edit(secret.txt)`, `edit(src/**)`) now also applies when a shell line reaches the file: `cat .env`, `sed -i s/a/b/ secret.txt`, `echo x > secret.txt`, `tee`, `cp`, `mv`, `rm`, a glob or a link that leads to it, and a recursive search or removal that starts above it. A line whose files cannot be read before it runs (a variable, a substitution, code passed inline to an interpreter, names piped to `xargs`) and that could touch such a file now asks. Nothing changes where no `read` or `edit` pattern is set. If a command now asks that you want to run without a question, name its files in the line, or narrow the rule.
