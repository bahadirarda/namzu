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
   Before it asks the launcher, the app ends what it owns of this install (see "When something keeps the
   switch from happening" below). The launcher writes `state: trial`, starts `app-<new>\Namzu-app.exe` and leaves.
7. **Trial.** When the window is shown and the engine is ready (or 20 s after the window if no project opens) the app
   runs `Namzu.exe --launcher-mark-good=<ver>`, then `namzu-updater --record-version` so Settings > Apps shows the new
   number, and replaces the launcher if the package brought a different `Namzu.exe.new`
   (`namzu-updater --update-launcher`). A version that ends within 60 s before that is rolled back at the next start,
   recorded in `failed`, and never tried again.
8. **Cleanup.** After a good start the launcher removes old `app-*`, `staging`, `failed` and legacy leftovers by exact
   name. The app runs no cleanup timer in this layout.

If the launcher cannot be started at Restart, the app starts again and says "The update is ready but could not be
applied. Namzu will try again the next time it starts." An installer is never shown.

## When something keeps the switch from happening

The launcher never switches while any `Namzu-app.exe` of this install still runs: two versions must not run side
by side. The window is not the only such process. The engines the app starts, and the hidden background schedule
service (`Namzu.exe --schedule-daemon`, which runs the app in node mode and never exits on its own), count too. A
service that was started by an earlier version stayed behind the quit and made every later switch silently refuse,
which showed as "Couldn't update Namzu" after every restart.

**What the app does** (`update-quiesce.ts`, run after the engines are stopped and before the launcher is asked):

1. It reads the process list once and keeps only programs at exactly `<install>\app-<version>\Namzu-app.exe`, the
   launcher's own rule, and sorts each by what it is, never by who its parent is (a parent that has exited breaks
   a chain, and the launcher starts the app detached). *Ours*: the schedule service of this install (its parent is
   this install's `Namzu.exe`, or its command line is the service's), a process the app tracks or started, and a
   node-mode helper of this install, which its command line shows: an engine (`acp --desktop`), a scheduled run
   (`schedule __fire`), the extension sign-in runner (`daemon run`) or the install's own `resources\cli` program.
   *A copy*: a bare app program that is none of these, a second Desktop. The match is by full path under this
   install, never by file name, so a helper of another install folder is not counted and is never ended.
2. It waits up to 5 s for ours to end on their own, ends the remaining ones by number (with their children), then
   waits up to 5 s more and looks once more. That is the whole bound: at most 10 s of waiting, plus the reads.
   A scheduled run that is cut off is recorded as interrupted by the scheduler and can be run again; after the
   restart Namzu says so once, with a count and no name: "A scheduled task was running when Namzu restarted. It
   stopped and can be run again." The Windows task starts the service again on the new version.
3. Nothing outside the install is touched, and a second copy is named, not ended, unless the person asks (step 6).
   The live app's own browser helpers (renderer, graphics, utility) end with it and are left alone, and so are those
   of a second copy (they go with it). A browser helper whose browser process is gone is ours. The process list is
   read as UTF-8, so an install path with Turkish letters still matches.
4. If anything is left, the switch is not attempted. The app keeps `update-attempt.json` with the holders (a
   process number and a role each, `service`, `app` or `copy`, and `refused` when ending it was tried and denied; no
   command line, no path), starts again on the installed version, and says in plain words what holds the install:
   "Namzu's background service was still running and could not be stopped" or "Another copy of Namzu is open
   (process number 4812)", always with "Your current version is still in place and nothing was changed". Try again
   runs the step again.
5. The log line `update_handover` carries what was found by kind (helper, run, service, copy) and what was left, by
   process number and role, so the next report names the process without a guess.
6. A second copy is not ended by the update on its own. The message offers **Close it and update**, which runs the
   step again with the person's word: the copy is ended with its children, the table is read again and the update
   goes on. Nothing outside the install is ended. When Windows refuses (another user, or higher rights), the
   message says Namzu isn't allowed to close it and the person closes it themselves, then presses Try again.
   What the app ends first (engines, runs, the service) is ended whether or not a copy is open; the service is
   started again when the switch does not happen.
7. A step that cannot read the process list does not block the update; the launcher decides.

A refused second launch no longer waits for ever on its question: the instance that answers is seen even when its
answer predates the refused launch's own start (its time is read before the single-instance lock is requested),
and an unanswered "not responding" question closes itself after a minute and starts nothing.


**The restart race.** The Windows task starts the background service every five minutes, so it could start again
between the app's clean-up and the launcher's idle check. While a hand-over is in progress the app writes
`<install>\logs\update-handover.json` with `{ at, until, service, home }`, where `until` is two minutes on and
`service` says whether the service was running. While that note stands (and `until` is in the future by no more than
ten minutes) a service start through this install's launcher exits quietly with code 0 and logs `daemon-held`. When
the launcher has started the app again, switched or not, it removes the note and, when `service` was true, starts the
service again with `Namzu.exe --schedule-daemon --home <home>`. When the hand-over fails in the app (a holder is
left, or the launcher could not be started) the app removes the note and starts the service again itself. A note
nobody removes ends by its own `until`, so background runs are never left off.

**What the launcher does** (`namzu-launcher-core::launch`, takes effect once the new launcher is in place): when
its 10 s idle wait ends with an app still running and a staged version waiting, it writes
`<install>\logs\update-blocked.json` with `{ version, at, holders: [{ pid, role }] }` and ends nothing. A later
start that finds the install idle, or a successful switch, removes the file. The app reads it at the next start
when its own record has no holders.

**The banner heals.** A failed-update record older than 24 hours is cleared at the start instead of being told
again, and the older "Close other Namzu windows" sentence is gone: the generic text is "Press Try again; if it
keeps failing, restart Windows first."

### A machine that is already stuck

The refusal happens in the launcher and the app that are already installed, so neither the staged update nor the
engine's own updates reach a machine stuck this way. The installer does: it is the one thing that does not go through
the refused switch. Once, in plain words:

1. Quit Namzu from the tray icon.
2. Run the newest installer from the downloads page.

The install smoke runs exactly this (`manual-installer-over-stuck`). If that does not clear it, the longer path below
still works. It needs these steps once, in plain words:

1. Open Namzu, go to the scheduled tasks page and switch off "Tasks run in the background, even when Namzu is
   closed", if the line is there.
2. Quit Namzu completely from the tray icon.
3. Open Task Manager, go to Details, and end every `Namzu-app.exe` and `Namzu.exe` that is left. Namzu is closed,
   so these are only leftovers.
4. Start Namzu from the Start menu. With nothing running, the launcher switches to the version that was already
   downloaded.
5. Switch the background runs on again.

The downloaded version that is waiting may be older than the newest one; the next restart then updates from it, now
with the step above in place. The fixed version arrives like any update.

## In the app

| File | What it does |
|---|---|
| `update-layout.ts` | detects the layout from the program path; reads `current.json` (the conformance vectors) |
| `update-feed.ts` | parses `latest.json` and the folder URL |
| `update-download.ts` | the resumable, checked download |
| `update-layout-updater.ts` | `LayoutUpdater`, behind the same slice the controller used for electron-updater |
| `update-layout-tools.ts` | runs the helper's commands and the launcher |
| `update-quiesce.ts` | ends what the app owns of the install before the switch, names what is left, reads the launcher's `update-blocked.json` |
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
`lingering`, `tampered`, `corrupt`, `rollback-crash`, `cleanup`, `uninstall`, the holder scenarios, and `migrate-swap`, `migrate-installer`, `migrate-unfinished`
from a published installer of the flat layout (Desktop 0.8.50 or older; the update feed's newest installer is a layout install, so the migrate scenarios
exit 3 with "not run" and the workflow shows a warning unless a flat installer is passed as `old_installer_url`). Each watches for an installer process and fails if one appears while the app updates itself, and
checks the seeded data is byte-identical.

The holder scenarios use the app's own Restart to update (a smoke build watches the file named by
`NAMZU_SMOKE_UPDATE_RESTART` and runs the same hand-over as the button; the other scenarios play the quit
themselves, which skips that code): `holder-service` starts the schedule service and expects the switch to succeed
with the service gone and no installer window; `holder-job` runs a process of the app executable that the app did not
start and expects it to be named in the attempt record and not ended, the install untouched, and the switch to
succeed once it is ended and Try again is used; `holder-service-published` starts from the newest published
installer and records whether that release refuses the switch (it never fails on the refusal, so the run shows the
field failure on a clean machine). `holder-service` stops with its own message when the build has no restart hook, so
a missing hook is never mistaken for the failure under test, and then checks the launcher's own `idle` line.
`manual-installer-over-stuck` is the one-time path: the newest published versioned release runs with its background
service on, the app is quit (the service stays, so the install is stuck), the new installer is run by hand, and the
scenario expects the new version running, the service back on it and no process of the old version left. No Windows task is registered on the
runner (only `schedule service install` makes one), so the scenario starts the service once the way that task does and checks the launcher
starts the current version's service. The smoke hook keeps its request file until the app has answered it (it is asked again while no update is
ready), and `rollback-crash` ends the new version at its start, after checking its trial is still on. The runs keep
`launcher.ndjson` and `update-blocked.json` with their other files.
`older-stuck-then-plain-start` is the way out for an install whose running version is too old to end its own background
service: the next version is staged, the switch is refused, then every process of the install is ended and Namzu is started
the plain way; the launcher finds the staged version whole and nothing running, and switches by itself.

## Not built

Delta updates, a macOS port, code signing of the launcher and the helper (antivirus may flag a new `Namzu.exe`), and a click-level test of the banner (the holder scenarios press Restart to update through a file, not a mouse).

## Known limits

- A trial version that crashes, exits non-zero or never shows a window before the engine is ready counts as a failed start and is not tried again on this machine; two in a row pause updating until a newer version. A normal quit (the person closes the window, exit code 0) after the window was shown does not count: the launcher is told (`--launcher-quit-clean`) and the same version runs again as a new trial.
- The sign-in entry, the Pal computer resume entry and the scheduled-task entry (`namzu schedule service`) all name `Namzu.exe`. The task runs `Namzu.exe --schedule-daemon --home <folder>`, which the launcher passes to the current version's app attached (no version switch, no trial bookkeeping); a task registered earlier with a version folder's program is registered again in this form when Namzu starts. A daemon that is already running keeps the files of the version it started from until it is restarted; cleanup does not remove a version whose app is running.
- After the bridge from the flat layout the first start of the new version is a trial that rolls back to the converted previous copy, not a state taken as good.
