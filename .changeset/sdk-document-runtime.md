---
"@namzu/sdk": minor
"@namzu/cli": minor
---

Add the document runtime on the engine side. `findPythonRuntime`, `checkPythonRuntime`, `startPythonRuntimeCheck`, `healthyPythonRuntime`, `foundPythonRuntime` and `withPythonRuntime` are new exports. When a runtime is installed (set by `NAMZU_PYTHON_RUNTIME`, under `~/.namzu/runtimes/python`, or a Desktop install), host shell commands find its `python` first on PATH with UTF-8 and no user site, and the terminal tells the model about the document libraries once the runtime passes a health check. Nothing changes on a machine without a runtime; no existing export changed.
