---
type: Guide
title: The Desktop launcher and the version folders
description: namzu-launcher and namzu-launcher-core, the Rust half of the updater that runs a new Desktop version on the next start without installing again; the install layout, current.json, the trial and rollback rules, cleanup, the manifest of an app folder, the launcher's command line, the conformance vectors and what only Windows CI proves.
resource: crates/namzu-launcher-core/src/machine.rs
tags: [desktop, updates, windows, rust]
status: draft
generated:
  by: claude-code/sonnet-5.5
  at: 2026-12-06
---

# The Desktop launcher and the version folders

Today an update replaces the install folder: the swap helper
([The Desktop update helper](desktop-updater.md)) renames a folder that Windows, a scanner or a stray
process may still hold. The replacement keeps every version in a folder of its own and moves one small
pointer. Nothing in use is renamed, the old version stays as `previous` for an automatic way back, and the
installer is never run again. This page is the first lane of that design: the portable rules and the
launcher program. The downloader, the packing, the feed and the migration from the flat layout are in
[How Desktop updates itself in the versioned layout](desktop-versioned-updates.md).

## The layout

```
%LOCALAPPDATA%\Programs\Namzu\
  Namzu.exe          the launcher (crates/namzu-launcher); shortcuts, the uninstall entry and namzu:// point here
  current.json       which version runs
  app-0.8.46\        the previous version
  app-0.8.47\        the current version: Namzu-app.exe, manifest.json, .ready, the whole Electron tree
  staging\           downloads and unpacking in progress, never run from
  failed\            folders set aside after a failed check
  logs\launcher.ndjson
```

User data stays in `%APPDATA%`, outside every version folder, so a rollback loses nothing.

## `current.json`

```json
{ "current": "0.8.47", "previous": "0.8.46", "state": "trial", "trialSince": 1765000000000,
  "failed": [{ "version": "0.8.45", "reason": "exited-early", "at": 1764000000000 }],
  "failures": 1, "paused": "0.8.45", "launcherVersion": "0.1.0" }
```

`state` is `ok` (the current version was marked good), `trial` (switched to, not yet marked good) or
`failed` (a start failed and there was no earlier version). A version is refused if it could name a folder
outside the install folder (`..`, a separator, a space), so a damaged or planted file cannot point the
launcher elsewhere. A reader ignores a field it does not know and a rewrite keeps it. The launcher is the
only writer, as a temporary file renamed over the old one.

## The rules (`machine.rs`)

At every start the launcher gives `decide` what it saw: the time, which versions have a running app, which
folders hold the program, and which are `ready` (a `.ready` marker equal to the digest of the folder's
`manifest.json`). The answer is the version to start and the new `current.json`.

1. **A trial whose app still runs** is left alone; the start runs the same version, and the app forwards the
   arguments (a `namzu://` link) to the window that is open.
2. **A trial whose app is gone.** If it lived at least the trial window (60 s) it counts as good. If it
   ended sooner it is given up on: `previous` becomes `current`, the version is added to `failed` and is
   never tried again, and no switch happens in the same start. With no usable `previous` the same version is
   started again, in state `failed`.
3. **Two given-up versions in a row** (`failures` reaches 2) set `paused` to the newest failed version:
   updating resumes only for a version newer than that. A trial that is accepted ends the count, and lifts a
   pause its version is above.
4. **A staged version** (newer than `current`, whole, `ready`, not failed, above the pause) becomes
   `current`, in trial, with `previous` set, only when no app of this install runs: two versions never run
   side by side, and a second start while the first app is up does not switch.
5. **A current folder that is gone** falls back to `previous`, recorded as failed (`missing`). With nothing to
   start the launcher logs `no-app` and exits 1.
6. A missing or damaged `current.json` is rebuilt from the folders: the newest version on disk, `ok`.
7. A version that cannot even be started (the file was removed, a scanner blocked it) is given up on at
   once and `previous` is started in the same run (`spawn-failed`).

The app ends a trial by running `Namzu.exe --launcher-mark-good=<version>` once its window is shown and its
engine is ready. A version that ends before that, within 60 s, is rolled back at the next start, unless it ended
normally: when the person closes the window or quits (exit code 0) after the window was shown, the app runs
`Namzu.exe --launcher-quit-clean=<version>`, which sets `quitClean` in `current.json`. The next start then runs the
same version again as a new trial (`trial-quit`) with nothing held against it and no switch. A crash, a non-zero
exit and an app that never showed a window send no such report and still count as a failed start.

After the bridge from the flat layout the first start of the new version is a trial too (`state: trial`, with
`previous` the converted copy): if it does not come up, the next start goes back to the copy the person had. The installer's conversion writes
that trial with no `trialSince`: a trial with no start time was never run, so the first start runs it and the
trial begins then (`promoted`); an early end after that rolls back as for any trial. A start that finds the trial's
app still running leaves `quitClean` as it is, so a quick relaunch during a normal quit does not turn it into a failure.

Versions compare as numbers, part by part (`0.8.10` is newer than `0.8.9`).

## Cleanup (`cleanup.rs`)

After a start whose state is `ok` (never in a trial: the old version is the way back) the launcher removes,
by exact name and nothing else: every `app-<version>` except `current` and `previous`; the contents of
`staging\` (not while an app of the install runs) and `failed\`; `Namzu.exe.old-*` left by a launcher update;
and, beside the install folder, the old swap helper's `<name>.old-*`, `.failed-*`, `.staging`, `.update-*`
(not newer than `current`) and a settled `<name>.swap-state.json`. Every name is one path component, never
`.` or `..`, and the vectors check that. A folder something still holds is skipped and tried at the next
start; nothing runs on a timer inside the app.

## The manifest of an app folder (`manifest.rs`)

`manifest.json` lists each file's relative path, size and SHA-256. The helper checks an unpacked folder
against it before the folder gets its final name, then writes `.ready` holding the SHA-256 of the manifest's
text, which is also the digest the feed names. A missing file, a different size or hash, an unreadable file
or a file the manifest does not name is a problem; `manifest.json` and `.ready` are the only extra files
allowed. Paths are refused if they could leave the folder or mean something else on Windows (`..`, a drive,
a stream, a reserved device name, a trailing dot or space), and two paths that differ only in case are
refused. The hash is streamed, so a 150 MB archive is not held in memory.

## The launcher program

`namzu-launcher` has no window and no console (the GUI subsystem). It finds its install folder from its own
path, never from the shortcut's working folder, takes `launcher.lock` for up to 3 s so two launchers do not
decide at once, runs the rules, starts `app-<version>\Namzu-app.exe` detached with the install folder as its
working folder and all other arguments unchanged, cleans up and exits. Exit codes: 0 started, 1 nothing could
be started (a message box on Windows, and a line in `logs\launcher.ndjson`), 64 bad command line.

| Flag | Meaning |
|---|---|
| `--launcher-wait-pid=<pid>` | wait up to 10 s for that process (the old app, on "Restart to update") before deciding |
| `--launcher-mark-good=<version>` | end the trial of that version; starts nothing |
| `--launcher-quit-clean=<version>` | the app of that trial ended normally before it was marked good; starts nothing |
| `--schedule-daemon …` (the app's own switch, among the arguments) | run the **current** version's app attached with these arguments, wait, and exit with its code; no switch of version, no trial, no cleanup. This is what the schedule service's Windows task starts |
| `--launcher-selftest` | print `namzu-launcher/1` (to a redirected output; a GUI program has no console) |

`--launcher-wait-pid` waits for the app, then for every app of the install (10 s each). When an app is still there and a staged version waits, the launcher starts the current version, writes `logs\update-blocked.json` (process numbers and roles, `service` for the app run by this install's own launcher, nothing else) and ends nothing; the file goes away when the install is idle at a later start or the switch succeeds. While the app hands over, it leaves `logs\update-handover.json`; a `--schedule-daemon` start that finds it fresh exits 0 and logs `daemon-held`, and once the launcher has started the app it removes the note and, when the note says the service was on, starts `Namzu.exe --schedule-daemon --home <home>` again. The app, not the launcher, ends its own processes ([how](desktop-versioned-updates.md#when-something-keeps-the-switch-from-happening)).

Any other `--launcher-` flag is refused; every argument that does not start with it is the app's.

## The crates and the vectors

| Crate | What it holds |
|---|---|
| `crates/namzu-launcher-core` | Plain Rust, tested on any platform: `current.rs`, `machine.rs`, `cleanup.rs`, `manifest.rs`, `sha256.rs`, `args.rs` and `launch.rs`, the whole start over a `Host` trait (clock, running apps, wait, spawn, log) and the `Fs` trait of `namzu-updater-core`. |
| `crates/namzu-launcher` | The executable. The process list, the wait on a pid and the detached start are the only Windows calls (`windows-sys`); the rest builds and runs on Linux, where the integration test starts a script as the app. |

`conformance/namzu-updater/launcher-*.json` hold the answers: `launcher-current.json` (reading and writing the
file), `launcher-transitions.json` (every rule above, plus `mark_good` and `recover`), `launcher-cleanup.json`,
`launcher-manifest.json` (digests, safe paths, verification, the `.ready` check) and `launcher-args.json`. They
are written by hand; the Rust tests read them (`tests/vectors.rs`), and the TypeScript updater of a later lane
reads the same files.

## What only Windows CI proves

`windows-helper` builds `namzu-launcher.exe` for x64 and arm64, runs the x64 tests (the selftest and the
mark-good of the real exe) and uploads the executable with its checksum. Not yet proved, and the work of the
later lanes and the install smoke: that a shortcut-started launcher in a locked working folder still
starts the app, the window gap of a real switch, an antivirus handle on a file of the old folder, and the
migration from the current layout. The launcher is unsigned until a signing certificate exists; it may need
to be sent to antivirus vendors for allowlisting.

## Review notes

- Cleanup removes an `app-<version>` folder only when the version is not the current or previous one **and** is not newer than the current one, or has failed. A folder for a newer version that has not failed is a staged update waiting for its restart; a start beside a running app, or any later cleanup, leaves it alone. The helper's `--cleanup` follows the same rule (`conformance/namzu-updater/launcher-cleanup.json`, `cleanup.json`).
- With `--launcher-wait-pid`, the launcher waits for that process and then until no `Namzu-app.exe` of the install is left (at most 10 s more), because a staged version is only switched to when no app of the install runs, and the helper processes of an app outlive its main process for a moment.
