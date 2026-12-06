---
type: Guide
title: The Desktop update helper
description: namzu-updater, the Rust helper that swaps a staged Desktop update into place after the app quits; the run in order, the update lock and the waiting window on a second launch, rollback and recovery, the one line left for the next start, the packing, the CI steps and what the Windows update smoke must prove.
resource: crates/namzu-updater-core/src/run.rs
tags: [desktop, updates, windows, rust]
status: draft
generated:
  by: claude-code/sonnet-5.5
  at: 2026-12-06
---

# The Desktop update helper

Updating the installed Desktop app has two slow or fragile moments: unpacking the new copy, and the
swap after the app quits. The first is done in the background (the installer's `--stage /S`, see
[Desktop](desktop.md#staging-the-update-while-you-work)). The second is done by `namzu-updater.exe`
when it is packed with the app. The NSIS installer stays the first install and the fallback.

The helper is two crates in the Rust workspace:

| Crate | What it holds |
|---|---|
| `crates/namzu-updater-core` | Plain Rust, tested on any platform: the rename plan, the rollback and recovery tables, the path rules, the state note, the wait policy, the command line, the messages, and the whole run over a `Host` trait and an `Fs` trait. |
| `crates/namzu-updater` | The executable. The Windows calls (mutex and lock file, process list, progress window, uninstall entry) are under `cfg(windows)`; `--selftest`, `--gc` and `--recover` also run elsewhere. |

## The run

1. The app (`src/main/update-handover.ts`) copies `resources\updater\namzu-updater.exe` to a folder under
   `%TEMP%` (never run from the folder that is about to be renamed), starts the copy detached with the
   command line below, and waits at most three seconds for the `ready` line on its standard output.
   It then quits. A missing helper, a missing staged copy, or a helper that ends before `ready` means
   the installer does the update as before.
2. The helper takes the named mutex `Local\NamzuUpdating-<user SID>` and the file
   `%LOCALAPPDATA%\Namzu\updating.lock`, opened with no sharing and delete-on-close, then says `ready`.
3. It opens a small window ("Updating Namzu...", a bar, no buttons, no close box) and asks Windows not to
   shut down while it works.
4. It waits for the app's process id and for every process whose program lives under the install folder,
   polling every 250 ms. After 15 s it ends what is left from the folder (never the app itself, which may still be saving: it is waited for up to the 30 s bound); after 5 s more, or 30 s in all, a process that
   will not end stops the update: nothing was renamed, the old app is started again.
5. It checks the staged folder (`Namzu.exe` and `resources\app.asar`, not empty), writes the note
   `<install>.swap-state.json` (`phase: swapping`), renames the install folder to
   `<install>.old-<version>` and the staged folder to the install folder (a busy folder is retried 20
   times, 250 ms apart), checks the result, writes the new version into the uninstall entry, and starts the
   new `Namzu.exe`.
6. If the new app is not still running two seconds later, the install folder is renamed to
   `<install>.failed-<version>`, the old folder is renamed back, and the old app is started.
7. Each step is logged with its time (`step=wait t=...ms`) to `%LOCALAPPDATA%\Namzu\logs\updater-<UTC>.log`;
   the last ten logs are kept.

The new app removes `<install>.old-*`, `<install>.failed-*`, `<install>.staging` and staged folders that
are not newer than itself 60 seconds after it starts (`namzu-updater --gc`). A folder something still
holds is left for the next start.

## The reopen guard

Right after the single-instance lock, the app probes `updating.lock` (`src/main/update-lock.ts`). While the
helper holds it, a start shows "Namzu is updating and will open in a moment" and polls every 250 ms.
If the lock is released within 3 s the start carries on; if not, the start ends, because the helper
starts the app itself when it is done. A start never runs against the folder being swapped, and a waiting
copy never lingers: one that did would be a process in the install folder (the helper would wait out its
grace period and end it) and would hold the single-instance lock against the app the helper starts. If
the helper dies, the system deletes the lock file. The `ready` line closes the gap between the app's exit
and the helper taking the lock.

The app the helper starts carries `NAMZU_UPDATE_RELAUNCH=1`, read once at start and removed, so it does
not wait for the lock the helper still holds while it checks that app. If a copy a person opened in that
moment took the single instance and the helper's app stepped aside, a running `Namzu.exe` in the install
folder counts as the new app being up and the update stands.

## Rollback and recovery

| What fails | State | What happens | Next start says |
|---|---|---|---|
| The staged copy is incomplete or the paths are refused | nothing moved | the old app is started again | "Namzu was not updated: ..." (kind `not-applied`) |
| A process will not end | nothing moved | the old app is started again | "... was still running. Your current version was kept." |
| The install folder cannot be moved aside | nothing moved | the old app is started again | "... its folder was in use. Your current version was kept." |
| The staged folder cannot be moved in, or fails its check | old folder aside | the old folder is renamed back | "The update failed. Your previous version was restored." (kind `rolled-back`) |
| The new app does not stay up | new copy in place | set aside, old folder renamed back | "The new version did not start. ..." |
| The helper is killed mid-swap | note says `swapping` | the next start runs `namzu-updater --recover` | "The update was interrupted. Your previous version was restored." or "... has been finished." |

The one line is written to `<userData>\update-result.json` as `{ kind, version, message }`
(`src/main/update-result.ts`). The next start records it (`update_result`), shows it in place of the
generic "installer left the old version" notice, and deletes the file.

A hard kill between the two renames leaves the install folder missing for a few milliseconds, so a
shortcut clicked in that window starts nothing once. The next installer run or `--recover` puts the old
copy back. Directory renames cannot close this window completely.

## Command line and exit codes

```text
namzu-updater --install <dir> --staged <dir> --version <v> --pid <n> --log <file> --user-data <dir> [--relaunch-args <arg>...]
namzu-updater --selftest                      prints namzu-updater/1
namzu-updater --gc <install> --version <v>    removes the leftovers
namzu-updater --recover <install> [--user-data <dir>]
```

Exit codes: 0 done, or not applied with its line left; 1 rolled back; 2 left for the installer; 3 another
updater is running; 64 bad command line.

`conformance/namzu-updater/` holds four vector files read by both sides: `plan.json` (names and refused
paths), `recover.json` (the recovery table against folder snapshots), `result.json` (the lines and the file
shape) and `args.json` (the exact command line the app builds and the crate parses).

## Packing and CI

- `electron-builder.yml` packs `extra/updater` as `resources\updater`. `scripts/stage-installer.mjs`
  copies the built helper in (`--updater <file>` or `NAMZU_UPDATER_EXE`); a named file that is missing is
  an error, and without one a note is written and the app updates through the installer alone. A manual
  release (`pnpm release desktop`) sets `NAMZU_UPDATER_EXE` to a build of
  `cargo build --release --locked --target x86_64-pc-windows-msvc -p namzu-updater`.
- `scripts/check-packed.mjs` asserts the helper is packed and, on Windows, that `--selftest` answers
  `namzu-updater/1`; `installer-after-pack.cjs` runs it.
- `ci.yml` builds the crate for both Windows targets in the `windows-helper` job and uploads it; the
  Rust format, lint and test steps cover the core crate on both paths. `desktop-release.yml` and
  `desktop-install-smoke.yml` build the x64 helper on a Windows runner and stage it. The installer is
  x64 only, so the arm64 helper is built and uploaded but not packed yet.

## What the update smoke proves

The `update-smoke` job (`desktop-install-smoke.yml`, `scripts/install-smoke-update.ps1`) runs five
scenarios with the helper taken from the staged copy's own resources:

- `helper-update`: the helper ends a straggler, swaps, updates the uninstall entry, starts the new copy
  (`engine_ready`), leaves `.old-<version>` that `--gc` removes, logs a time per step and finishes within
  30 s; the installer fallback is then timed on the same machine and the ratio is written to the job
  summary.
- `helper-reopen`: a start during the swap shows the waiting window and logs `update_wait`, no second app
  comes up, and exactly one Namzu main process is left afterwards.
- `helper-killed`: the helper is killed between its two renames; the lock goes with it, `--recover`
  puts the old copy back, and the line about it is left.
- `helper-locked`: a held file makes the swap roll back; the old copy is whole and started again and
  the lock is released.
- `helper-missing`: the packed helper answers its self test, then is removed; the installer fallback
  still updates.

The timings in this page are targets until a runner has measured them. Antivirus work moves into the
background staging; it does not go away, and an unsigned helper started from `%TEMP%` may meet SmartScreen
or Defender, in which case the installer fallback applies.
