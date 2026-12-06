---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Python that comes with Namzu no longer reads "Not working" on a slow first start, and nothing waits for it to be ready. On a fresh Windows install the first start reads thousands of new files while the virus scanner looks at each one, so the old 5 second import check timed out and the shell never got Python. Now the shell puts Python on PATH whenever its folder is present and valid (a file check; no process is started, nothing is timed), the model's prompt line follows presence and says Python is for any scripting task, and the pip layer is made on the first `pip` command instead of at start. Settings shows "Python: Installed · 3.12.14 · 22 libraries (+2 added)" read from the files ("Missing" only when the folder is absent), and a Check button runs a real one-off check on demand (120 second limit) with a plain result. The row, `namzu runtime status` and the prompt line call it "Python".

SDK (additive, one default changed): new `presentPythonRuntime()`; `healthyPythonRuntime()` is now `@deprecated` and returns the same thing, the runtime when present, not only after an import check passed. `checkPythonRuntime` is now a plain on-demand check with a 120 second default limit (was 5 seconds) and no cache; `PythonRunner`, `PythonRun`, `IMPORT_TIMEOUT_MS` and a `runner`/`timeoutMs` option are added, and `home`, `fresh`, `now` and `clearPythonHealthCache` are `@deprecated` no-ops. `settledPythonLayer()` now creates the layer on first use. To keep the old behaviour of putting Python on PATH only after an import check, call `checkPythonRuntime` yourself first.
