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

The app stages only an installer that has the stage mode: an installer from before it takes `--stage /S`
for a plain silent install, which ends the running app. `firstStageVersion` in
`packages/desktop/src/main/updater.ts` is the first release that has it; a downloaded update below that
number, or one that is not newer than the running app, is never staged and installs on quit as before
(the app logs `update_staged` with "not staged"). Raise the constant if the release that carries the
stage mode is numbered higher. A failed update step now logs its step and a fixed code (an updater
code, an HTTP status or a network error name), never the message.

The versioned layout that replaces the swap (new folder, pointer file, no rename of anything in use) has
its own commands in the same helper: see [the layout commands](desktop-updater-layout.md).

The helper is two crates in the Rust workspace:

| Crate | What it holds |
|---|---|
| `crates/namzu-updater-core` | Plain Rust, tested on any platform: the rename plan, the rollback and recovery tables, the path rules, the state note, the wait policy, the command line, the messages, and the whole run over a `Host` trait and an `Fs` trait. |
| `crates/namzu-updater` | The executable. The Windows calls (mutex and lock file, process list, progress window, uninstall entry) are under `cfg(windows)`; `--selftest`, `--gc` and `--recover` also run elsewhere. |

## The run

1. The app (`src/main/update-handover.ts`) picks a helper (see "Which helper runs"), copies it to a
   folder under `%TEMP%` (never run from a folder that is about to be renamed), asks it `--selftest`,
   starts the copy detached with the command line below, and waits at most three seconds for the
   `ready` line on its standard output. It then quits. When no helper can be used the installer does
   the update as before.
2. The helper takes the named mutex `Local\NamzuUpdating-<user SID>` and the file
   `%LOCALAPPDATA%\Namzu\updating.lock`, opened with no sharing and delete-on-close, then says `ready`.
3. It opens a small window ("Updating Namzu...", a bar, no buttons, no close box) and asks Windows not to
   shut down while it works.
4. It waits for the app's process id and for every process whose program lives under the install folder,
   polling every 250 ms. After 15 s it ends what is left from the folder (never the app itself, which may still be saving: it is waited for up to the 30 s bound); after 5 s more, or 30 s in all, a process that
   will not end stops the update: nothing was renamed, the old app is started again.
5. It checks the staged folder (`Namzu.exe` and `resources\app.asar`, not empty), copies the old copy's
   `Uninstall *.exe` into it (the installer writes the uninstaller after its own swap, so a staged copy has
   none, and the uninstall entry points at that file), writes the note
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
holds is left for the next start. The sweep does not run at all in a process that is downloading an
update, unpacking one or holding a staged one (`UpdateController.holdsUpdateFiles`): `<install>.staging`
is also the name of an unpacking in progress, and the sweep deleted it a minute after start in the
`auto-stage` smoke (the installer then reported that the staged `Namzu.exe` was missing).

## Which helper runs

The helper that does an update is the one that came with the version being installed, because a fix
to the helper has to reach the update that needs it. The app tries, in order:

1. the helper of the **staged copy** (`<install>.update-<version>\resources\updater\namzu-updater.exe`);
2. the helper of the **installed copy** (the running app's own `resources\updater`), when the staged one
   is missing, does not answer `--selftest`, speaks a protocol this app does not, or ends before it
   says `ready`;
3. the **installer** (`quitAndInstall`), when neither can be used. The update is never left without a way.

Each choice that is passed over is written to the app's diagnostic log with the reason. A helper that
exits with 3 (another helper is already running) stops the order: no other choice would do better. The
app also looks at `updating.lock` before it starts anything: while a helper of an earlier attempt holds
it, the update answers "Another update is still finishing" and nothing else starts or quits.

Which way ran is recorded three times: the app's `update_swap_started` event (`hand-over: started via
staged-helper`), the helper's log (`update ... protocol=1 via=staged-helper`), and, when the update did
not end in the new version, the `via` field of `update-result.json`. The installer path is `via installer`
in the app's event only, since the installer writes `installer.log`.

### The protocol

The command line has a version, so a helper and an app of different releases can still agree.

- The app passes `--protocol <n>` (this app speaks 1). A line without it is protocol 1, so an earlier app
  still works with a newer helper.
- `namzu-updater --selftest` prints `namzu-updater/<current>` and then `accepts <min>-<max>`. A newer
  helper keeps accepting every older protocol it knows. A first line alone is an older helper that
  accepts 1 up to its own number.
- The app runs a helper only when its own number is inside that range; a helper refuses a line outside its
  range with exit code 65, before it takes the lock or says `ready`.
- `conformance/namzu-updater/protocol.json` holds the `--selftest` readings and the order above as cases;
  the crate (`protocol.rs`) and the app (`update-handover.ts`) both run every one.

The cargo feature `protocol-next` builds a helper that claims the next number (2, accepting 1-2). It exists
only so the update smoke can prove a newer staged helper still updates an older app; no release build uses it.

Files a helper leaves under `%TEMP%\namzu-updater-*` are removed by a later start (`update-gc.ts`).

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
namzu-updater --install <dir> --staged <dir> --version <v> --pid <n> --log <file> --user-data <dir> [--protocol <n>] [--via <staged-helper|installed-helper>] [--relaunch-args <arg>...]
namzu-updater --selftest                      prints namzu-updater/<n> and accepts <min>-<max>
namzu-updater --gc <install> --version <v>    removes the leftovers
namzu-updater --recover <install> [--user-data <dir>]
namzu-updater --stage | --health | --prepare | --cleanup | --update-launcher | --capabilities   the versioned layout, see desktop-updater-layout.md
```

Exit codes: 0 done, or not applied with its line left; 1 rolled back; 2 left for the installer; 3 another
updater is running; 64 bad command line; 65 a protocol this helper does not speak.

`conformance/namzu-updater/` holds five vector files read by both sides: `plan.json` (names and refused
paths), `recover.json` (the recovery table against folder snapshots), `result.json` (the lines and the file
shape) `args.json` (the exact command line the app builds and the crate parses) and `protocol.json` (the self test readings and the order of choices).

## Packing and CI

- `electron-builder.yml` packs `extra/updater` as `resources\updater`. `scripts/stage-installer.mjs`
  copies the built helper in (`--updater <file>` or `NAMZU_UPDATER_EXE`); a named file that is missing is
  an error, and without one a note is written and the app updates through the installer alone. A manual
  release (`pnpm release desktop`) sets `NAMZU_UPDATER_EXE` to a build of
  `cargo build --release --locked --target x86_64-pc-windows-msvc -p namzu-updater`.
- `scripts/check-packed.mjs` asserts the helper is packed and, on Windows, that the first line of `--selftest` is
  `namzu-updater/1`; `installer-after-pack.cjs` runs it.
- `ci.yml` builds the crate for both Windows targets in the `windows-helper` job and uploads it; the
  Rust format, lint and test steps cover the core crate on both paths. `desktop-release.yml` and
  `desktop-install-smoke.yml` build the x64 helper on a Windows runner and stage it. The installer is
  x64 only, so the arm64 helper is built and uploaded but not packed yet.

## What the update smoke proves

The `update-smoke` job (`desktop-install-smoke.yml`, `scripts/install-smoke-update.ps1`) runs one fresh Windows
machine per scenario. The installer scenarios are `success`, `locked`, `killed`, `stage-restart`, `later-quit`,
`swap-locked`, `swap-missing`, `swap-killed` and `stage-failure`; the helper takes the staged copy's own resources:

- `helper-update`: the helper ends a straggler, swaps, updates the uninstall entry, starts the new copy
  (`engine_ready`), leaves `.old-<version>` that `--gc` removes, logs a time per step and finishes within
  30 s; the installer fallback is then timed on the same machine and the ratio is written to the job
  summary.
- `helper-reopen`: a start during the swap shows the waiting window and logs `update_wait`, no second app
  comes up, and exactly one Namzu main process is left afterwards. The scenario writes `processes-after-helper.log` (the Namzu processes and their start times every half second for 20 s after the helper) and, on a failure, `crash-events.log`; the app's own `process_exit` event in `desktop.ndjson` says when a copy ended by itself.
- `helper-killed`: the helper is killed between its two renames; the lock goes with it, `--recover`
  puts the old copy back, and the line about it is left.
- `helper-locked`: a held file makes the swap roll back; the old copy is whole and started again and
  the lock is released.
- `helper-missing`: the packed helper answers its self test, then is removed; the installer fallback
  still updates.
- `helper-changed`: the staged copy carries a helper built with `protocol-next` (it says `namzu-updater/2`,
  accepts 1-2). The staged helper is chosen, runs with `--protocol 1 --via staged-helper`, the update
  succeeds through it, its log names both, and no staged folder or lock is left.
- `helper-broken`: the staged helper fails `--selftest`; the order falls past it (the previous release has
  no helper) to the installer, which updates, with no lock left behind.
- `auto-stage`: nothing is played by the script. The new copy is installed and started, and its update feed
  is a local server (`NAMZU_UPDATE_FEED_URL`, loopback) that offers a higher version of the same installer.
  The app checks 30 s after it starts, downloads and stages by itself. The same app process must still run
  60 s after the app logged `update_staged` (pids and parent pids are sampled every 0.5 s into
  `auto-stage-processes.log`), exactly one `<folder>.update-*` folder must exist, the app must not have
  logged `update_failed`, and `installer.log` must show a `run: stage mode` line and no `run: install mode`
  line, `end leftovers: ending` or `moved ... .old` line. Every installer run now writes its mode and command
  line as its first line, and a stage run never ends a program.

The previous release has no hand-over code, so the script plays the app's part in choosing the helper
(`Choose-Helper`); the order itself is held by `update-handover.test.ts` and `protocol.json`.

What the first run of the installer scenarios found, and the fixes. `stage-restart` found that the staged
copy was never renamed into place: the installer template writes `uninstallerIcon.ico` into the install
folder before the swap, so the folder was not empty and the rename onto it always failed; the installer
then unpacked the copy a second time and left the staged folder behind. The swap now clears loose files
first, retries a busy folder, and a finished install removes any staged copy of its own version.
`locked` and `swap-locked` held `resources\app.asar` exclusively, the one file the old app needs to start,
so "the old app starts again" could not be true; they now hold a file the app does not read, and
`installer.log` says `starting the previous copy again`.

The first run of the helper scenarios found two more. The swap left the new folder without
`Uninstall Namzu.exe` (the staged copy never has one), so the helper now carries the old copy's uninstaller
into the staged folder before it renames. And the smoke read the helper's exit code as empty for every
helper it started with redirected output (a process started that way reports no code once it has ended
unless its handle was taken while it ran), which failed `helper-update`, `helper-reopen`, `helper-changed`
and `helper-locked` on the exit-code check alone; `Start-Updater` now takes the handle.

The timings in this page are targets until a runner has measured them. Antivirus work moves into the
background staging; it does not go away, and an unsigned helper started from `%TEMP%` may meet SmartScreen
or Defender, in which case the installer fallback applies.
