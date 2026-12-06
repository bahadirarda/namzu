---
type: Design
title: Desktop toolchain
description: Which programs the engine starts on a person's computer (git, node, npx, npm), what happens when one is missing, and how an installed Namzu Desktop carries its own Node, npm and (on Windows) Git so nothing is installed by hand.
resource: packages/desktop/src/main/bundled-toolchain.ts
tags: [desktop, installer, node, git, requirements]
status: draft
generated:
  by: namzu/desktop-toolchain
  at: 2026-12-02
---

# Desktop toolchain

A person installs Namzu Desktop and it works. No feature asks for git or Node to be installed by hand.
The installer carries a **toolchain** under `resources/toolchain`, and the app puts it on the engine's
`PATH` only where the computer has no usable program of its own.

## What the engine starts

| Where | Program | If it is missing |
| --- | --- | --- |
| Managed checkouts for delegated work and sessions (`@namzu/sdk` `GitWorktreeDriver`, the CLI's managed worktrees) | `git` | the checkout is refused with git's own error; the turn does not start there |
| Safe git reads: workspace fingerprint, turn snapshot, environment context, tracked-file check for local settings | `git` | the read is skipped and the turn goes on without that detail |
| Plugin and marketplace sources fetched from a git address | `git` | the fetch fails with a message that git was not found |
| A new project folder (`new-project.ts`) | `git init` | ignored: a project without git is still a project |
| External tool servers started from `command` (`node server.js`, `npx -y some-server`, `npm exec`) | `node`, `npx`, `npm` | the server is listed as not working with the spawn error (`ENOENT`) |
| Plugin-shipped tool servers, skills that run a script, hook commands | whatever the entry names, usually `node` or `npx` | the entry fails with the shell's "not found" |
| The engine itself and the Desktop's own short commands | the app's own executable run as Node (`ELECTRON_RUN_AS_NODE`) | never missing: it is the app |

On Windows `spawn('npx')` cannot start `npx.cmd` without a shell even when Node is installed, so an `npx`
tool server never started there. That is fixed as part of this page.

## Node, npm and npx

The toolchain holds three shims in `toolchain/bin` (`node.cmd`, `npm.cmd`, `npx.cmd` on Windows; scripts
elsewhere). Each sets `ELECTRON_RUN_AS_NODE=1` and runs the app's executable; `npm` and `npx` run the
vendored npm in `toolchain/npm` (a pinned registry tarball, which bundles its own dependencies). The pin
(version and sha256) is `NPM` in `scripts/stage-toolchain.mjs`.

Which Node the engine uses is decided each time an engine starts (`planToolchain`):

- The computer's own `node` is used when it is on `PATH` and at least 22.13, the line the engine needs.
  The shim folder is then put **after** `PATH`, so it only supplies a tool the computer lacks.
- Otherwise the shim folder goes **first** and everything the engine starts runs on the app's Node.
- The setting **Use Namzu's own Node** (`alwaysUseBundledNode`, off by default, applies to the next
  conversation) puts the shims first whatever the computer has. So the app's Node is used by default only
  when there is no usable computer Node.

The engine is told what was chosen through `NAMZU_TOOLCHAIN_DIR` and `NAMZU_TOOLCHAIN_NODE`
(`bundled` or `system`). A stdio tool server whose command is `node`, `npx` or `npm` is then started as
the app's Node (with `ELECTRON_RUN_AS_NODE=1`) running the vendored npm, or, on Windows with the
computer's Node, as `node` running the vendored `npm-cli.js` (`resolveStdioProgram` in
`packages/sdk/src/connector/mcp/stdio-program.ts`). Shell commands such as hooks find the shims on `PATH`.
Without those variables nothing changes: the CLI outside the app is untouched.

A limit worth knowing: the app's Node is Electron's, so a package that downloads a native binary for
Node's ABI may not find one. Choosing the computer's own Node avoids it, which is why it wins when usable.

## Git

- **Windows:** when no `git.exe` is on `PATH`, `toolchain/git` (MinGit, the minimal Git for Windows;
  version, URL and sha256 are `MINGIT` in `stage-toolchain.mjs`, fetched at release build time like the
  Python runtime) is put after `PATH`. Its `LICENSE.txt` and a note with the source location travel with it.
- **macOS:** `/usr/bin/git` is a stub that makes the system offer the Command Line Tools install the first
  time something runs it. That is the least work for the person and needs nothing bundled; until they accept,
  the rows in the table above behave as "missing". Nothing is bundled because the offer is the system's own
  and installs git for every program.
- **Linux:** git comes from the distribution's package manager; Namzu bundles nothing, and the rows above
  behave as "missing" until it is installed.

Measured for Git for Windows 2.56.1 (x64): 52.7 MB zip, 128 MB unpacked, added to the installer's own
compression. npm 11.21.3: 3.0 MB tarball, 9.6 MB unpacked once its manuals and docs are removed.

## The command shell on Windows

The `bash` tool runs lines in Git Bash where Git for Windows is installed. MinGit, the portable Git above, has
no `bash.exe`: its `usr\bin\sh.exe` is dash, a POSIX shell. When the first `git` on `PATH` is MinGit's, the
tool runs lines in that `sh.exe` (permission rules read them as `sh`, not `bash`), so a PC with nothing
installed still runs commands without an approval for every cmd.exe line. A real `bash.exe` always wins; a
`git.exe` inside the working directory is never trusted (`findGitBash` and `findGitSh` in
`packages/sdk/src/tools/command-shell.ts`). A shell script that needs bash-only syntax (arrays, `[[ ]]`,
process substitution) fails there with the shell's own message; the tool's text already says it is POSIX sh.
`stage-toolchain.mjs` refuses a MinGit archive that has no `usr/bin/sh.exe`.

## The computer use driver

On Windows `resources/computer-use/cua-driver/cua-driver.exe` is the pinned cua-driver (MIT; version, URL and
both SHA-256 values in `scripts/cua-driver-pin.json`, which a test holds to the pin in
`packages/computer-use/src/adapters/cua-driver/provision.ts`). `stage-cua-driver.mjs` checks the archive and
the executable inside it before it stages them, and writes `NAMZU-CUA-DRIVER.txt` (version, source, hashes,
licence). The app tells the engine where it is in `NAMZU_CUA_DRIVER_BUNDLED`; the engine uses it only when it
is the pinned build (size and SHA-256) and otherwise falls back to its own download, so a damaged copy never
runs. About 34 MB unpacked.

## What the app carries, in one list

`scripts/bundled-programs.mjs` lists every program the installer carries and the files each needs: Node.js and
npm, Git, the command shell, the Windows helper, the computer use driver. The staging scripts, `check-packed.mjs`
and the Settings rows read it (the app's copy, `src/main/bundled-programs.ts`, is held to it by a test). Settings
▸ Desktop app ▸ Programs Namzu works with shows one row per program: **Installed** or **Missing**, read from the files on disk (nothing is started to look), with a plain reason when missing ("Reinstall Namzu to bring it back"). The
Python for documents has its own row. A development run, which carries none of them, lists none.

## Build and checks

- `scripts/stage-installer.mjs` calls `stageToolchain` (`scripts/stage-toolchain.mjs`), which writes
  `extra/toolchain`; `electron-builder.yml` packs it as `resources/toolchain`.
- `scripts/check-packed.mjs` (run by the after-pack hook) fails the packaging when the shims, the npm entry
  files or, on Windows, `git/cmd/git.exe`, `git/usr/bin/sh.exe` or the computer use driver (and, with the
  after-pack hook, its hash against the note beside it) are not packed. A build that lost a program fails there,
  not on a person's first run.
- `scripts/packed-smoke.mjs` runs `node --version`, `npm --version`, `npx --version` and `git --version`
  through the packed shims on the target platform, and the npm answers must equal the pinned version; it also
  has the shell run `echo ok`.
- `.github/scripts/check-toolchain-pins.mjs` (a step of `ci.yml` and of `release.yml`) fails when a pin has lost
  its SHA-256, names a host that is not the publisher's, or when Desktop and the CLI pin different builds of
  the same program (MinGit, the computer use driver). Nothing is downloaded.
- `scripts/install-smoke.ps1` (CI, Windows only) starts node, npm, git, the shell and the computer use driver
  from the installed app with an empty environment whose only `PATH` entry is System32, and fails when the
  driver cannot load on a PC without the Visual C++ runtime.
