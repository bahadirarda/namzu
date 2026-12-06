---
type: Guide
title: Building the document runtime
description: How the Desktop installer gets its own Python 3.12 with the document libraries, built from pinned downloads: the pin and wheel lock files, the builder, what is stripped, the folder layout, the pip block, the packed-app and install-smoke checks, and the measured sizes per platform.
resource: scripts/runtime/build-python-runtime.mjs
tags: [desktop, runtime, python, documents, installer]
status: draft
generated:
  by: claude-code/sonnet-5.5
  at: 2026-12-06
---

# Building the document runtime

Namzu Desktop carries its own Python so that nobody installs one to get a Word, Excel, PowerPoint or PDF file. The
runtime is CPython 3.12.14 (python-build-standalone `install_only_stripped`) with openpyxl, XlsxWriter, python-docx,
python-pptx, pypdf, pdfplumber, pdfminer.six, pypdfium2, pdf2image, reportlab, lxml, Pillow, numpy and pandas, plus what
those need (cffi, cryptography, charset-normalizer, et-xmlfile, pycparser, python-dateutil, typing-extensions, tzdata).
Local speech builds its environment on the same interpreter. This page is the build and packing side; the engine side
(finding the runtime, the shell tool's PATH, the on-demand check) is in the SDK's document runtime page.

## Folder layout

```
<root>/runtime.json          schema 1, runtimeVersion, pythonVersion, pbsRelease, platform, builtAt, interpreter, packages[]
<root>/LICENSES/             PSF-LICENSE.txt, THIRD-PARTY.txt, one folder per package with its licence texts
<root>/python/               python.exe (Windows, with python3.exe beside it) or bin/python3 plus bin/python (macOS, Linux)
```

In the installed app the root is `resources/runtime/python`. Packages are installed into the interpreter's own
site-packages, not a venv, so the folder can be moved: the build fails if any text file names the build folder.

## Pins and the wheel lock

- `scripts/runtime/pins.json` pins, per platform (`win32-x64`, `win32-arm64`, `darwin-arm64`, `darwin-x64`, `linux-x64`),
  the interpreter archive's URL and sha256, the python-build-standalone release (`20260901`) and the runtime version
  (`1.0.0`). It moves when the Python, the release or the wheel list changes.
- `scripts/runtime/wheels.json` lists every wheel for every platform, with its PyPI URL and sha256. It was resolved once
  with `pip install --dry-run --report` for cp312 on each platform tag and checked to give the same 22 packages everywhere.
  `cryptography` is held at 46.0.3, the newest version with a wheel on every platform (Windows on ARM stops there);
  `pypdfium2` is 5.9.0 and `pdfplumber` 0.11.10 for the same reason (macOS wheels of newer ones need a newer macOS tag).
- A download whose sha256 differs is refused. A package with no wheel for a platform fails the build; nothing is
  built from source. No package that declares a GPL, LGPL or AGPL licence ships (the build reads each package's declared
  licence and stops on those, and on a package that declares none), so there is no PyMuPDF. matplotlib is left out.
  Two wheels carry copyleft code inside them, which their declared licence does not say, and
  `LICENSES/THIRD-PARTY.txt` names both: lxml's Windows and macOS wheels link libiconv (LGPL-2.1) statically, and
  numpy's wheels carry the GCC runtime library (GPL-3.0-or-later with the GCC Runtime Library Exception). Their texts
  are in `LICENSES/lxml/` and `LICENSES/numpy/`. The LGPL notice for lxml is an open question for the owner (the
  alternative is to leave lxml out, which python-docx and python-pptx need).
- `pdftoppm` is not shipped; pdf2image imports but a page is rendered with pypdfium2.

## The builder

```bash
node scripts/runtime/build-python-runtime.mjs --platform win32-x64 --out <new folder> [--archive <dir>] [--cache <dir>]
```

It downloads the pinned interpreter and wheels into a cache (`NAMZU_RUNTIME_CACHE`, default a temporary folder), checks
every hash, extracts the interpreter, and installs the wheels for the target with the build machine's own pip
(`--platform`, `--no-deps`, `--no-index`, `--only-binary`), so any platform builds on Linux. It then removes pip's
console scripts and every entry in `bin` or `Scripts` except python itself, adds `python3.exe` (Windows) or a `python`
link (macOS and Linux), removes pip's `direct_url.json` records (they name the download cache), writes
`sitecustomize.py` and the licence files, strips, precompiles, writes `runtime.json`, and, when the machine can run the
target, starts it with `-I -B` and imports every library.

Precompiled: after stripping, the build host's Python 3.12 compiles the standard library and the libraries to
`.pyc` with `--invalidation-mode unchecked-hash` (bytecode of one CPython minor version is the same on every platform,
and a hash-based file stays valid whatever an installer does to file times). The shell runs the interpreter with
`PYTHONDONTWRITEBYTECODE=1`, so without these every run compiled pandas and numpy again: the import line took 2.0 s
against 0.6 s on a fast Linux machine, and a first start is slower still on a Windows disk a virus scanner
reads. The cost is about 11 MB compressed per platform.

Stripped (before that): `__pycache__`, `.pyc`, `.pyi`, `tests` and `test` folders of the libraries, `idlelib`, `tkinter`, `turtledemo`,
`lib2to3`, the standard library's `test`, Tcl and Tk (folders and libraries), headers, import libraries, man pages and
test extension modules. Kept on purpose: `venv`, `ensurepip` and `pip` (local speech creates its environment with them;
`python -m venv` needs `ensurepip`, so the contract's wish to drop it is not followed), `numpy/testing` and
`pandas/_testing` (pandas imports them), every dist-info.

With `--archive` the folder is also packed as `namzu-python-<version>-<platform>.tar.zst` and its entry (file, bytes,
sha256, rawBytes) is merged into `namzu-python-<version>-manifest.json`. The manifest carries sha256 only; it is not signed
with the kernel feed key. Nothing is uploaded by this script.

## The pip block

`site-packages/sitecustomize.py` stops `pip install` and `pip uninstall` run by the runtime's own interpreter with
"The Namzu document libraries are fixed. Use the installed libraries, or tell the person what is missing." (exit 1).
It acts only when `sys.prefix == sys.base_prefix`, so the speech venv (another prefix, which does not see the base
site-packages either) is not affected, and neither is the writable layer the shell tool puts first on PATH (a virtual
environment with its own prefix, where `pip install` works and lands outside the runtime folder; see
[The document runtime](../sdk/document-runtime.md#the-writable-layer)). `pip list` and `pip download` still work.

## `namzu runtime`

`namzu runtime status` says where the runtime was found (environment variable, `~/.namzu/runtimes/python`, or a
Desktop install), its version, whether it runs (a real import check run on the spot, with a 120 s limit), where added libraries go and
which were added; `--json` prints the same facts. `namzu runtime setup` says the document runtime is already set up
(naming the Desktop copy when that is the one in use), or, until a download is published, prints: "The document
runtime is not published yet. Desktop installs include it; the terminal download arrives with the next release."
and exits 0. Source: `packages/cli/src/commands/runtime.ts`, `packages/cli/src/runtime/`.

## Packing and checks

- `packages/desktop/scripts/stage-installer.mjs` runs the builder for the installer's target into
  `extra/runtime/python` (or copies a folder given with `--runtime-dir`, after checking its `runtime.json` names the
  target platform); `electron-builder.yml` maps it to `resources/runtime/python`. The old `extra/python` is gone.
- `check-packed.mjs --python-runtime <folder> [platform]` checks a staged or packed folder (runtime.json for the platform,
  the interpreter, every library folder, `sitecustomize.py`, the notices). `installer-after-pack.cjs` runs the same check
  on every packed app and, on the Windows build machine, starts the packed interpreter with an empty environment and
  requires the import line to print `ok`.
- `desktop-release.yml` and `desktop-install-smoke.yml` run the staged-folder check after staging.
  `install-smoke.ps1` repeats the import check on the installed copy with no PATH and requires `pip install` to be refused.

## Measured size (build of 2026-12-06, runtime 1.0.0)

The table was measured before the precompile step. Measured again with it on linux-x64: 277.5 MB shipped, archive
73.9 MB (+44 MB unpacked, +11 MB compressed), import line 0.52 s instead of 2.0 s. Expect the other platforms to grow by
the same order, so the Windows installer grows by about 145 MB unpacked (from the bare 65 MB to roughly 210 MB).

| Platform | Interpreter only | Libraries added, unstripped | Shipped (unpacked) | Archive (.tar.zst) |
|---|---|---|---|---|
| win32-x64 | 63.3 MB | 209.1 MB | 160.7 MB | 43.3 MB |
| win32-arm64 | 63.6 MB | 188.7 MB | 142.0 MB | 38.1 MB |
| darwin-arm64 | 65.1 MB | 229.2 MB | 194.2 MB | 54.3 MB |
| darwin-x64 | 65.8 MB | 237.0 MB | 202.1 MB | 55.2 MB |
| linux-x64 | 98.1 MB | 271.8 MB | 233.2 MB | 62.9 MB |

("Libraries added, unstripped" is the whole folder before stripping.) The biggest parts of the Linux folder are pandas
(28 MB), numpy and its libraries (44 MB), Pillow's libraries (15 MB) and cryptography (14 MB). The bare interpreter the
installer carried before was 65 MB unpacked, so the Windows installer grows by about 96 MB unpacked without the precompile step; its compressed
growth is measured on the Windows build, not here.
