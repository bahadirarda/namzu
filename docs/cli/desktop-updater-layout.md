---
type: Guide
title: The updater helper's versioned-layout commands
description: namzu-updater's commands for the versioned app layout (app-<ver> folders and current.json) - stage a package into a new folder, check it with --self-check, clean up what is no longer kept, replace the launcher - the files and names they use, the archive rules, the JSON they print and the conformance vectors.
resource: crates/namzu-updater-core/src/stage.rs
tags: [desktop, updates, windows, rust]
status: draft
generated:
  by: claude-code/sonnet-5.5
  at: 2026-12-06
---

# The updater helper's versioned-layout commands

[The update helper](desktop-updater.md) swaps a staged folder over the install folder. The versioned
layout replaces that swap: a new version is written to a **new folder** next to the running one, and
only a small pointer file changes. Nothing in use is renamed. This page covers the helper's side of the
layout (lane L2 of the updater redesign). The swap commands, `--selftest` and the protocol
`namzu-updater/1` are unchanged and stay for the bridge period.

## The layout

```text
<root>\Namzu.exe              the stable launcher
<root>\namzu-updater.exe      the helper
<root>\current.json           which version runs, which is kept, the trial state
<root>\app-<ver>\             one version; `.ready` inside once it is whole; `manifest.json` at its top
<root>\staging\<ver>.partial\ where a package is unpacked, never run from
<root>\failed\<ver>\         a version that failed its check
```

`current.json` is shared with the launcher. The helper reads and writes it through
`namzu_updater_core::layout`, replaces it through a temporary file in the same folder, and writes back
every field it does not know, so a field the launcher adds survives a helper write.

```json
{ "current": "0.9.2", "previous": "0.9.1", "state": "ok", "trialSince": 1765000000,
  "failed": [{ "version": "0.9.0", "reason": "health-check:timed-out" }], "launcherVersion": "2" }
```

`state` is `ok`, `trial` or `failed`. The model and the file names live in the core crate
(`layout.rs`) so the launcher crate shares them rather than copying them.

## The commands

```text
namzu-updater --stage --install <root> --version <v> --archive <file> [--manifest-digest <sha256>] [--archive-sha512 <sha512>]
namzu-updater --health --install <root> --version <v> [--timeout-ms <n>] [--engine-protocol <min>-<max>]
namzu-updater --prepare ...                  --stage then --health (the flags of both)
namzu-updater --cleanup --install <root>
namzu-updater --update-launcher --install <root> --version <v> --launcher-version <n>
namzu-updater --capabilities                 prints layout/1 and the command names
```

Each prints one line of JSON and exits 0 with `{"ok":true,...}`, or exits 1 with
`{"ok":false,"code":"...","message":"..."}`; 64 is a bad command line and 65 a swap protocol this helper
does not speak. `--selftest` still answers `namzu-updater/1` and `accepts 1-1`; the layout commands have
their own number, `layout/1`, from `--capabilities`, so the app asks for them separately and an older
helper simply does not know the word. The staging, check and cleanup commands lower the helper's priority
to below normal first.

### `--stage`

1. Checks the SHA-512 of the archive when the feed gave one (`archive-hash`).
2. A whole `app-<ver>` from an earlier call (its manifest checks out) is only marked and reported as
   `already-staged`; one that is not whole is removed and redone.
3. Unpacks into `staging\<ver>.partial` (a leftover partial folder is removed first). Formats: `.zip` and
   `.tar.zst`. An entry that names a path outside the folder (`..`, a drive, an absolute path) or is a link
   refuses the whole archive; nothing is left behind.
4. Checks the unpacked tree against its `manifest.json`: version, the digest the feed gave, then every file's
   size and SHA-256, and no file the manifest does not list (`verify-failed`).
5. Renames the partial folder to `app-<ver>` (a busy name is retried eight times, 250 ms apart) and writes
   `.ready`, holding the manifest digest. A helper killed anywhere leaves a partial folder or a final folder
   without its marker; the next call redoes or marks it.

The manifest is `{ "version", "files": [{ "path", "size", "sha256" }] }`. Its **digest** is the SHA-256 of the
lines `path NUL size NUL sha256 LF`, sorted by path; the feed carries the same digest.

### `--health`

Runs `app-<ver>\Namzu-app.exe --self-check --user-data-dir=<root>\staging\<ver>.selfcheck` with the folder as
its working directory and ends it after the timeout (10 s by default). The app must print and exit 0:

```text
namzu-app/<version>
engine-protocol <n>
```

The version must be the one asked for, and `n` inside `--engine-protocol` when that is given. On any other
outcome (no start, no answer in time, a non-zero exit, another version, a protocol outside the range) the
folder moves to `failed\<ver>` (`<ver>-2` when that name is taken) and `current.json` gets one entry in
`failed` with the reason `health-check:<code>`. The running and the previous version are never put aside.

### `--cleanup`

Runs only when `current.json` says `ok` and the current version's folder exists. It removes every
`app-<other>` except the two versions `current.json` names, the stages in `staging` for a version that is not
newer than the running one (a newer stage may be the next update), everything in `failed`, a launcher the
self-update replaced (`Namzu.exe.old-*`, `Namzu.exe.next`), and what the swap layout left beside the root
(`<root>.old-*`, `.failed-*`, `.staging`, older `.update-*`, `<root>.swap-state.json`) unless a swap is
still in progress. A moved-aside `<root>.old-<previous>` stays until `app-<previous>` exists. Names are
matched exactly and must be plain names; a name that will not go is skipped and tried at the next start.

### `--update-launcher`

For the version marked good, a package may carry `Namzu.exe.new` at the top of its app folder. The helper
copies it to `Namzu.exe.next`, renames the running `Namzu.exe` to `Namzu.exe.old-<n>` (Windows allows
renaming a running executable), renames `.next` into place and writes `launcherVersion`. A call after a kill
between the renames finishes or undoes the run first. The package's own copy is left whole.

## Trust

Until code signing exists, integrity is the hash chain: the feed's archive SHA-512 and manifest digest, then
every file's SHA-256. Check the archive hash before trusting the manifest, and the manifest digest before
trusting the files; the helper does both when it is given both.

## Tests and vectors

`conformance/namzu-updater/` holds four more files, read by the Rust tests (and by the Desktop updater's
tests once its module reads them): `layout.json` (the names and the shapes of `current.json`),
`manifest.json` (safe paths, manifest parsing, the digest computed by an independent implementation, tree
checks), `cleanup.json` (what is removed for a listing) and `health.json` (the answer text and the decision
over a run). The stage, the health check, the cleanup and the launcher update also run over an in-memory tree
and a scripted host (`crates/namzu-updater-core/tests/layout_flow.rs`), and the built executable runs over
real folders with a real zip and `.tar.zst`, an archive that tries to leave its folder, and a script
standing in for the app (`crates/namzu-updater/tests/layout.rs`). The Windows-only parts (priority, the
hidden window of the child) are built by CI's `windows-helper` job; the update smoke is where the staged
copy is run for real.
