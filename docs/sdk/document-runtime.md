---
type: Reference
title: The Python runtime
description: How the engine finds the Python that comes with Namzu (documents, data work and scripts) by a file check, puts it on a shell command's PATH, and tells the model about it.
resource: packages/sdk/src/runtime/python-runtime.ts
tags: [sdk, runtime, python, documents, shell]
status: stable
generated: { by: process:claude-code, at: 2026-12-06T00:00:00Z }
---

# The Python runtime

Namzu carries its own Python 3.12 for documents, data work and scripts, with the libraries documents need (openpyxl, xlsxwriter, python-docx, python-pptx, pypdf, pdfplumber, pypdfium2, reportlab, pandas, numpy, lxml, Pillow), so a person never installs Python. Desktop ships it inside the app; the terminal can download it with `namzu runtime setup`. This page is the engine side: finding it, checking it and exposing it to shell commands. The folder layout and `runtime.json` are fixed by the build.

## Finding it

`findPythonRuntime()` (`runtime/python-runtime.ts`) returns the first valid folder of:

1. `NAMZU_PYTHON_RUNTIME`, a runtime root. Desktop sets it for the engine it starts.
2. The newest `~/.namzu/runtimes/python/<version>/`, versions compared as dotted numbers (`1.10.0` is newer than `1.9.0`).
3. A Desktop install on the same machine (`%LOCALAPPDATA%\Programs\Namzu` on Windows, `/Applications/Namzu.app` on macOS, `/opt/Namzu` or `~/.local/share/namzu-desktop` on Linux), under `resources/runtime/python`.

A folder counts only when `runtime.json` parses with `schema: 1`, its `platform` equals this machine's (`win32-x64`, `darwin-arm64`, ...), and its `interpreter` is a file inside the folder (a link is accepted only when it ends at a regular file inside the folder). The answer is cached for 60 seconds per process. The result carries `root`, `interpreter`, `binDir`, `runtimeVersion`, `pythonVersion` and `source` (`env`, `home` or `desktop`).

## Presence, not a health check

Nothing gates on running Python. `startPythonRuntimeCheck()` (`runtime/python-state.ts`) only finds the folder, once per process, by a file check: a valid `runtime.json` and the interpreter file. No process is started and nothing is timed, so a slow disk or a virus scanner reading thousands of new `.pyc` and `.dll` files after an install cannot make Python look broken or keep it off PATH. `presentPythonRuntime()` answers at once with the runtime when it is present (`healthyPythonRuntime()` is a deprecated alias), `foundPythonRuntime()` is the same record.

`checkPythonRuntime(runtime)` (`runtime/python-health.ts`) is the real check, run only when someone asks for it (`namzu runtime status`, the **Check** button in Settings). It runs the interpreter with `-I -B` in an empty temporary folder and a cleaned environment, importing every library above, with a generous 120 second cap (`IMPORT_TIMEOUT_MS`). It answers `{ ok: true, ms }` or `{ ok: false, reason, detail }` where `reason` is `missing`, `timeout`, `import` or `start`. Nothing is cached. It takes an injectable `runner`, so tests move no clock.

## In a shell command

`withPythonRuntime(env, runtime)` (`utils/python-on-path.ts`) is applied next to `withNodeOnPath` in the bash tool, for host commands only, whenever the runtime is present. It puts the runtime's folder at the FRONT of `PATH`, sets `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`, `PYTHONNOUSERSITE=1`, `PYTHONDONTWRITEBYTECODE=1` and `NAMZU_PYTHON_RUNTIME=<root>`, and removes `PYTHONHOME`, `PYTHONPATH` and every `PIP_*` variable so a person's own Python setup cannot affect it. The engine's own environment is never changed. A machine without a runtime gets no change at all. The command waits only for the file lookup, never for Python.

## The writable layer

The runtime's own folder is read-only to the person and is replaced on every update, so a library added with `pip install` goes into a layer of its own (`runtime/python-env.ts`): a virtual environment made from the base with `python -m venv --system-site-packages --without-pip`, so every preinstalled library stays visible and the base is never written to. `pip` and `pip3` are small launchers in the layer that run the base's pip module.

- **Where.** `~/.namzu/runtimes/python-env/<runtimeVersion>/`. Desktop points `NAMZU_PYTHON_ENV_DIR` at a folder in its data folder (`<userData>/python-env`), so an app update leaves the layer where it was. The layer is made lazily, on the first command that mentions `pip`, which waits for it; any other command uses it when it exists and otherwise runs on the base, so a command never waits for a layer it does not use.
- **A new base version.** The layer is keyed by `runtimeVersion` and remembers the base interpreter it was made from (`.namzu-layer.json`); another version, or a moved base, makes a new layer. What was added is kept beside the layers in `added-requirements.txt` (`pip freeze --local` after any shell command that runs pip), and a new layer reinstalls it in the background. While that reinstall has not finished (for instance offline) the list is only added to, never shortened.
- **The base block stays.** The base's `sitecustomize.py` still stops `pip install` by the base's own interpreter; it acts only when `sys.prefix == sys.base_prefix`, so pip inside the layer works. If the layer cannot be made, a command runs on the base and an install says the libraries are fixed.
- **In a command.** `withPythonRuntime(env, runtime, platform, layer)` puts the layer's folder first on PATH, then the base's, sets `VIRTUAL_ENV` to the layer (a person's own `VIRTUAL_ENV` is removed) and `PIP_DISABLE_PIP_VERSION_CHECK=1`; `PYTHONNOUSERSITE=1` keeps the system and user site out. The engine's own environment is untouched. A `pip install` is still a package install to the permission floor, so it is asked about as before.

`inspectPythonLayer` and `readAddedPackages` (also exported) say what is on disk without making a layer; `namzu runtime status` and Desktop's row read them.

## What the model is told

When a shell tool is offered, the runtime is present and commands run on the host, the environment facts carry one line (`DOCUMENT_RUNTIME_FACT` in `packages/cli/src/context/environment.ts`): Python 3.12 is on PATH as `python` for any scripting task, not only documents, with the document libraries already in it; `pip install` anything else, and it goes into Namzu's own environment, not the system. When the runtime is missing, the line is left out.

See also [The bash tool](bash-tool.md#node-on-the-shells-path).
