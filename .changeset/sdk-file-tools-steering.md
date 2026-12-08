---
'@namzu/sdk': patch
---

Model-visible text change: the `bash` tool description now pairs each file tool with the shell commands it replaces (read over cat/head/tail/sed -n, edit over sed -i/awk, write over echo >/heredocs, grep/glob over grep/rg/find) and says the shell is for programs, builds, tests and git; the sentence that said a `cat`/`head`/`sed -n` of a literal path counts as a read is gone from it (the credit itself is unchanged). The approval line (`authorization.askReason`) now says when a sed or here-document is written through a redirect the check cannot read. Nothing a caller passes changes; only the description text and the one-line reason differ.
