---
type: Reference
title: The document runtime
description: How the engine finds the Python runtime that carries the document libraries, checks it, puts it on a shell command's PATH, and tells the model about it.
resource: packages/sdk/src/runtime/python-runtime.ts
tags: [sdk, runtime, python, documents, shell]
status: stable
generated: { by: process:claude-code, at: 2026-12-06T00:00:00Z }
---

# The document runtime

Namzu carries its own Python 3.12 with the libraries documents need (openpyxl, xlsxwriter, python-docx, python-pptx, pypdf, pdfplumber, pypdfium2, reportlab, pandas, numpy, lxml, Pillow), so a person never installs Python. Desktop ships it inside the app; the terminal can download it with `namzu runtime setup`. This page is the engine side: finding it, checking it and exposing it to shell commands. The folder layout and `runtime.json` are fixed by the build.

## Finding it

`findPythonRuntime()` (`runtime/python-runtime.ts`) returns the first valid folder of:

1. `NAMZU_PYTHON_RUNTIME`, a runtime root. Desktop sets it for the engine it starts.
2. The newest `~/.namzu/runtimes/python/<version>/`, versions compared as dotted numbers (`1.10.0` is newer than `1.9.0`).
3. A Desktop install on the same machine (`%LOCALAPPDATA%\Programs\Namzu` on Windows, `/Applications/Namzu.app` on macOS, `/opt/Namzu` or `~/.local/share/namzu-desktop` on Linux), under `resources/runtime/python`.

A folder counts only when `runtime.json` parses with `schema: 1`, its `platform` equals this machine's (`win32-x64`, `darwin-arm64`, ...), and its `interpreter` is a file inside the folder (a link is accepted only when it ends at a regular file inside the folder). The answer is cached for 60 seconds per process. The result carries `root`, `interpreter`, `binDir`, `runtimeVersion`, `pythonVersion` and `source` (`env`, `home` or `desktop`).

## Checking it

`checkPythonRuntime(runtime)` (`runtime/python-health.ts`) runs the interpreter with `-I -B`, in an empty temporary folder and a cleaned environment, importing every library above, with a 5 second cap. It answers `{ ok: true, ms }` or `{ ok: false, reason, detail }` where `reason` is `missing`, `timeout`, `import` or `start`. A pass is cached in memory per (root, version) and on disk for 24 hours in `<root>/.health.json`, or `~/.namzu/runtimes/python-health/<version>.json` when the folder is read-only. A failure is never written to disk.

`startPythonRuntimeCheck()` (`runtime/python-state.ts`) runs both in the background, once per process. Nothing waits for it: `foundPythonRuntime()` and `healthyPythonRuntime()` answer at once from what it has found so far.

## In a shell command

`withPythonRuntime(env, runtime)` (`utils/python-on-path.ts`) is applied next to `withNodeOnPath` in the bash tool, for host commands only, and only once the runtime has passed its health check (a broken runtime never shadows the person's own `python`). It puts the runtime's folder at the FRONT of `PATH`, sets `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`, `PYTHONNOUSERSITE=1`, `PYTHONDONTWRITEBYTECODE=1` and `NAMZU_PYTHON_RUNTIME=<root>`, and removes `PYTHONHOME`, `PYTHONPATH` and every `PIP_*` variable so a person's own Python setup cannot affect it. The engine's own environment is never changed. A machine without a runtime gets no change at all, and a command started before the background lookup finishes simply runs without it.

## The writable layer

The runtime's own folder is read-only to the person and is replaced on every update, so a library added with `pip install` goes into a layer of its own (`runtime/python-env.ts`): a virtual environment made from the base with `python -m venv --system-site-packages --without-pip`, so every preinstalled library stays visible and the base is never written to. `pip` and `pip3` are small launchers in the layer that run the base's pip module.

- **Where.** `~/.namzu/runtimes/python-env/<runtimeVersion>/`. Desktop points `NAMZU_PYTHON_ENV_DIR` at a folder in its data folder (`<userData>/python-env`), so an app update leaves the layer where it was. The layer is made once the health check passes, in the background; a command that mentions `pip` waits for it, any other command uses it only when it is ready and otherwise runs on the base.
- **A new base version.** The layer is keyed by `runtimeVersion` and remembers the base interpreter it was made from (`.namzu-layer.json`); another version, or a moved base, makes a new layer. What was added is kept beside the layers in `added-requirements.txt` (`pip freeze --local` after any shell command that runs pip), and a new layer reinstalls it in the background. While that reinstall has not finished (for instance offline) the list is only added to, never shortened.
- **The base block stays.** The base's `sitecustomize.py` still stops `pip install` by the base's own interpreter; it acts only when `sys.prefix == sys.base_prefix`, so pip inside the layer works. If the layer cannot be made, a command runs on the base and an install says the libraries are fixed.
- **In a command.** `withPythonRuntime(env, runtime, platform, layer)` puts the layer's folder first on PATH, then the base's, sets `VIRTUAL_ENV` to the layer (a person's own `VIRTUAL_ENV` is removed) and `PIP_DISABLE_PIP_VERSION_CHECK=1`; `PYTHONNOUSERSITE=1` keeps the system and user site out. The engine's own environment is untouched. A `pip install` is still a package install to the permission floor, so it is asked about as before.

`inspectPythonLayer` and `readAddedPackages` (also exported) say what is on disk without making a layer; `namzu runtime status` and Desktop's row read them.

## What the model is told

When a shell tool is offered, the runtime is healthy and commands run on the host, the environment facts carry one line (`DOCUMENT_RUNTIME_FACT` in `packages/cli/src/context/environment.ts`): Python 3.12 with the document libraries is on PATH as `python`; if another library is needed, `pip install` it, and it goes into Namzu's own environment, not the system. Until the check passes, or when the runtime is missing, the line is left out.

See also [The bash tool](bash-tool.md#node-on-the-shells-path).
