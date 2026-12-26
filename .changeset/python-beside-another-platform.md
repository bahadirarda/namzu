---
'@namzu/sdk': patch
---

`findPythonRuntime` also looks in `~/.namzu/runtimes/python/<platform>-<arch>/<version>`. A runtime is put there when one of another platform already has `python/<version>`, so that processes of both (x64 and arm64 on one computer) keep theirs.
