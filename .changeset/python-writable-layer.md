---
"@namzu/sdk": minor
"@namzu/cli": minor
"@namzu/desktop": patch
---

The document Python can install libraries. A `pip install` in the shell tool now lands in a writable layer in Namzu's own folder (`~/.namzu/runtimes/python-env/<version>`; Desktop keeps it in its data folder), never in the system or in the read-only runtime, and the preinstalled libraries stay visible. Libraries added are remembered and reinstalled when a newer runtime replaces the base. New SDK exports: `ensurePythonLayer`, `readAddedPackages`, `recordAddedPackages`, `inspectPythonLayer`, `pythonEnvPaths`, `readyPythonLayer`, `settledPythonLayer`; `withPythonRuntime` takes an optional layer as its fourth argument, and a shell command's environment gains `PIP_DISABLE_PIP_VERSION_CHECK=1` and `VIRTUAL_ENV` (a person's own `VIRTUAL_ENV` is removed there). The model is told it may `pip install` what is missing instead of that the libraries are fixed. New terminal commands `namzu runtime status` and `namzu runtime setup` (setup says the download is not published yet). Desktop's Python for documents row shows how many libraries were added. Nothing is removed; no existing export changed.
