---
type: Guide
title: How Desktop updates itself in the versioned layout
description: The whole path of a Desktop update in the versioned layout, from the release that publishes latest.json and the app archive, through the app downloading and unpacking in the background, to the launcher opening the new version on the next start, with the trial and rollback, the packing of the layout and the installer, the bridge from the flat layout, and what the update smoke proves.
resource: packages/desktop/src/main/update-layout-updater.ts
tags: [desktop, updates, windows, release]
status: draft
generated:
  by: claude-code/sonnet-5.5
  at: 2026-12-06
---

# How Desktop updates itself in the versioned layout

An install in this layout is one folder with a stable launcher and one folder per version
([The Desktop launcher and the version folders](desktop-launcher.md)). An update writes a **new folder** and
moves one pointer; nothing in use is renamed and no installer runs. The rules of the folders live in Rust
([the helper's layout commands](desktop-updater-layout.md)); this page is the part around them: the app, the
packing, the release, the installer and the move from the flat layout.

## The path of one update

1. **Feed.** `desktop-latest` carries `latest.json` beside `latest.yml` and the installer. `latest.json` is
   `{ schema: 1, version, archive: { name, size, sha512 }, manifestDigest }`; the archive is the whole
   `app-<version>` tree as a zip, named `Namzu-app-<version>.zip`. `latest.yml` and the installer stay for
   installs that still update the old way.
2. **Check.** 30 s after start and every 4 h the app reads `latest.json` from the folder named by its baked
   `app-update.yml` (or `NAMZU_UPDATE_FEED_URL` on this machine). A version that is not newer, one that failed here
   (`failed` in `current.json`) or one at or below a `paused` mark is not offered.
3. **Download** (`update-download.ts`). To `staging\download\`, as `.partial`, resumed with a Range request, 2x the
   size free, SHA-512 and size checked, moved to its name only when whole. A wrong hash removes the partial.
4. **Unpack and check** (`namzu-updater --prepare`, run from the running version's `resources\updater`). Unpacks into
   `staging\<ver>.partial` at low priority, checks every file against `manifest.json` and the digest the feed
   names, renames to `app-<ver>`, writes `.ready`, then runs `Namzu-app.exe --self-check` on scratch user data.
   A version that fails is moved to `failed\` and recorded; the running version is never touched.
5. **Ready.** The banner and Settings say a restart will update. The running app keeps working.
6. **Switch.** Either way the launcher does it, under 2 s of its own time:
   - *Restart to update*: the app starts `Namzu.exe --launcher-wait-pid=<pid>` detached and quits.
   - *Nothing clicked*: at the next start of `Namzu.exe` the launcher sees a whole staged version and switches.
   The launcher writes `state: trial`, starts `app-<new>\Namzu-app.exe` and leaves.
7. **Trial.** When the window is shown and the engine is ready (or 20 s after the window if no project opens) the app
   runs `Namzu.exe --launcher-mark-good=<ver>`, then `namzu-updater --record-version` so Settings > Apps shows the new
   number, and replaces the launcher if the package brought a different `Namzu.exe.new`
   (`namzu-updater --update-launcher`). A version that ends within 60 s before that is rolled back at the next start,
   recorded in `failed`, and never tried again.
8. **Cleanup.** After a good start the launcher removes old `app-*`, `staging`, `failed` and legacy leftovers by exact
   name. The app runs no cleanup timer in this layout.

If the launcher cannot be started at Restart, the app starts again and says "The update is ready but could not be
applied. Namzu will try again the next time it starts." An installer is never shown.

## In the app

| File | What it does |
|---|---|
| `update-layout.ts` | detects the layout from the program path; reads `current.json` (the conformance vectors) |
| `update-feed.ts` | parses `latest.json` and the folder URL |
| `update-download.ts` | the resumable, checked download |
| `update-layout-updater.ts` | `LayoutUpdater`, behind the same slice the controller used for electron-updater |
| `update-layout-tools.ts` | runs the helper's commands and the launcher |
| `update-layout-runtime.ts` | restart hand-over, ending the trial, the notes ("Updated to X", "The update to X was rolled back"), `--self-check` |
| `updater.ts` | `UpdateController` with `layout: true`: nothing installs on quit, no `quitAndInstall` |

`--self-check` prints `namzu-app/<version>` and `engine-protocol 1` and exits before the single-instance lock and any window.
The start-at-sign-in entry names the launcher, so it survives every update. electron-updater is still used by an install in the flat layout.

## Packing and the installer

`packages/desktop/scripts/pack-layout.mjs` takes electron-builder's unpacked app and builds, in one pass: the layout root
(`Namzu.exe` the launcher, `current.json`, `app-<ver>\` with the Electron program renamed `Namzu-app.exe`, `manifest.json`,
`.ready`, `Namzu.exe.new`, and `resources\updater\namzu-updater.exe` copied to the root for the bridge), the archive, `latest.json`
and `SHA256SUMS`. The zip is written by `zip-writer.mjs` (deflate, no zip64); the helper reads it. The installer is built by
electron-builder with `--prepackaged <root>`, so it carries the layout.

`build/installer.nsh`: over a layout install it writes the new `app-<ver>` beside the others and moves nothing aside; over the flat
layout it is the converter: it moves the old folder aside, installs the layout, and once the new copy checks out turns the old folder
into `app-<old>` (its `Namzu.exe` renamed `Namzu-app.exe`) and writes `current.json` with `previous`. It is a one-click installer and
asks nothing.

## The release

`desktop-release.yml`: the helper job also builds `namzu-launcher`; the package job packs the folder, gives the launcher the app icon
(rcedit), runs `pack-layout.mjs`, builds the installer around the layout and uploads `desktop-layout`. The publish job checks
`latest.json` against the archive, uploads the archive and the installer, and **last** `latest.json` and `latest.yml`, so neither names a
file that is not there. The release keeps this version's and the previous version's archive.

## From the flat layout (the bridge)

An installed 0.8.4x cannot be changed, so its next update runs its own code against this release:

1. **Swap-first.** The old app downloads `Namzu-Setup-N.exe`, runs it as `--stage /S`, and hands the swap to the helper of the staged
   copy. The staged copy is already the layout, and its helper is the new one. It sets its working folder off the install folder (the
   cause of the old `MoveAside` failures), swaps, moves the old copy to `app-<old>`, and treats the launcher exiting as normal as long
   as `Namzu-app.exe` stays up for 2 s.
2. **Installer fallback.** When the swap fails the old app runs the installer, which converts as above.
3. **Unfinished staging.** A half-unpacked folder is ignored and removed; the installer converts.

The previous version is the old flat copy, so a rollback goes back to the app the person had. Trust until a signing certificate exists
is the hash chain: `latest.json` over TLS, the archive's SHA-512, then every file's SHA-256.

## What the update smoke proves

`install-smoke-update.ps1` (see `desktop-install-smoke.yml`, Windows runners only): `fresh`, `background`, `next-launch`, `shortcut-cwd`,
`lingering`, `tampered`, `corrupt`, `rollback-crash`, `cleanup`, `uninstall`, and `migrate-swap`, `migrate-installer`, `migrate-unfinished`
from the newest published installer. Each watches for an installer process and fails if one appears while the app updates itself, and
checks the seeded data is byte-identical.

## Not built

Delta updates, a macOS port, code signing of the launcher and the helper (antivirus may flag a new `Namzu.exe`), and an in-app
"Restart to update" test beyond what the smoke can do without a click (it plays the click).

## Known limits

- A trial version that crashes, exits non-zero or never shows a window before the engine is ready counts as a failed start and is not tried again on this machine; two in a row pause updating until a newer version. A normal quit (the person closes the window, exit code 0) after the window was shown does not count: the launcher is told (`--launcher-quit-clean`) and the same version runs again as a new trial.
- The sign-in entry, the Pal computer resume entry and the scheduled-task entry (`namzu schedule service`) all name `Namzu.exe`. The task runs `Namzu.exe --schedule-daemon --home <folder>`, which the launcher passes to the current version's app attached (no version switch, no trial bookkeeping); a task registered earlier with a version folder's program is registered again in this form when Namzu starts. A daemon that is already running keeps the files of the version it started from until it is restarted; cleanup does not remove a version whose app is running.
- After the bridge from the flat layout the first start of the new version is a trial that rolls back to the converted previous copy, not a state taken as good.
