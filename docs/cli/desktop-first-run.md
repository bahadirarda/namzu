---
type: Guide
title: First run in Desktop
description: The one page a new Desktop profile opens on: Ready models, Connect, the folder search, trust only for ticked folders, the extras, Start and Skip, when it shows, and what it reads.
resource: packages/desktop/src/renderer/first-run-page.tsx
tags: [cli, desktop, first-run, projects, trust]
status: draft
generated:
  by: process:first-run-page
  at: 2026-12-08
---

# First run in Desktop

A new Desktop profile opens on one page instead of the empty welcome. It is a single left-aligned column:
"Welcome to {product name}", the line "Setting up {computer name}.", then three bands, each with a label on the
left and its rows on the right, separated by hairlines. A footer stays at the bottom of the window with **Skip**
and **Start**, so both are reachable in a small window. The product name and the computer name are read at run
time (the brand pack decides the name; a pack changes only that text and the small logo).

## Models

- **Ready rows.** Every model that can answer now is listed with a green **Ready**, a line that says how
  ("Signed in on this computer.", "A key is saved on this computer.", "Running on this computer."), and its
  icon. A note under them says the sign-ins of two of the services are read to show usage limits, and only appears
  when one of those is ready (the two are the ones the Usage page can read).
- **Add more models** opens a two-column grid, each with **Connect**. A sign-in opens the browser flow Settings
  already uses (a code or address to finish, **Cancel**, **Retry**); a key shows a field, **Save** and **Cancel**,
  and the key is cleared from the page the moment it is sent. **Another provider, or your own endpoint** opens the
  endpoint dialog of Settings. A connected row moves up to the Ready rows. With nothing ready the list opens by
  itself, titled **Connect a model**, and a later connection does not close it.
- Free models are not listed. A model is connected by a sign-in or a key.

## Projects

- **Find my projects** is the only thing that reads other tools' history, and nothing is read before it is
  pressed. The page says what is read: folder paths and git remotes, never messages or files.
- The answer is a list of folders (up to 80 are drawn, the count says when there are more), each with its path,
  its `owner/name` remote or "no git remote", and when it was last used. Nothing is ticked at first. **Select
  recent** ticks folders used in the last 30 days that have a remote; **Clear** unticks all.
- Ticking only selects. With at least one box ticked, a consent line says what trusting a folder means and
  **Trust and add N folders** adds exactly the ticked ones, each through the same folder check as the folder
  dialog. A folder that is broad, or holds settings that would start something by itself, is not added here: its
  row says to use **Choose folder**, which opens the folder dialog with the closer look. **Start** and **Skip**
  never trust a folder.
- **Choose folder** adds a folder yourself through the system picker and the folder dialog of "Trust this folder?".

### What the search reads

The search runs in Desktop's main process (`project-scan.ts`). It looks only in the session-history folders other
coding tools keep in your home (`CLAUDE_CONFIG_DIR` or `~/.claude`, `CODEX_HOME` or `~/.codex`):

- from each history file it reads at most the first 1 MiB and 1000 records, until the first working-folder
  field; no other field is parsed or kept, and message text is never read;
- from each folder it reads `.git` (a directory, or a worktree's pointer file), the shared git `config` (at most
  1 MiB) and the `origin` url. A credential in the url is removed; only `owner/name` leaves the reader;
- at most 5000 files per source, 500 folders and 6 seconds; a limit stops the search early and says so;
- links inside the history folders are not followed; a folder that no longer exists, is not a directory, or is the
  home folder, a drive or filesystem root, a temp folder, Downloads or one of Desktop's own folders is left out;
  duplicates merge by real path, and a linked worktree is listed as its main checkout;
- Windows drive paths read on Linux or WSL become `/mnt/<drive>/...`, and `/mnt/<drive>/...` read on Windows becomes
  the drive path; any other foreign path is dropped. On Windows a network share (`\\host\share`), a device path
  (`\\?\`, `\\.\`) and a `//host/share` path are dropped too, so a history file cannot make this computer reach
  another machine; only the WSL share of this computer's own Linux folders is kept;
- a folder is listed as a linked worktree's main checkout only when its pointer file leads to a real
  `<checkout>/.git/worktrees/<name>` folder; any other pointer is not followed.

The result is kept in memory for the life of the page, per window. It is not written to disk, logged or sent over
the network. Adding folders accepts only paths the last search returned.

## Extras

- **Notifications** writes `attentionSignals` (on by default) when pressed.
- **Computer use** writes `computerUse.enabled` (off by default) when pressed, and asks the confirmation Settings
  asks first. There is no phone row and no network row on this page.

## When it shows

`first-run.json` in Desktop's data folder holds `{ finishedAt, outcome }` once the page is over: `started`
(Start), `skipped` (Skip) or `existing` (written silently, without showing the page, for a profile that already
has projects, trusted folders, project names or a saved conversation). Main decides once before the first paint, so the normal start
never flashes. Closing the window before the end saves nothing but the switches already pressed, and the next
start shows the page again. If the file cannot be written the page stays and says "Could not save your choice. Try
again." Start needs a ready model ("Connect a model to start." says so); Skip is always there and lands on the
normal welcome. A window on the page closes at once, since it has no workspace to answer a close.

## Proof

`project-scan.test.ts` (parsing, huge and binary files, links, vanished and excluded folders, worktrees, the
time bound), `first-run.test.ts`, `first-run-model.test.ts`, and `e2e/ux-first-run.test.mjs` (Ready rows, Connect
by a scripted sign-in and by a key, the search with fake history in a scratch home, trust only for what was ticked
and confirmed, Start, Skip, never again, the extras, and the layout at 1440x900 and 900x700 in both themes). Every
other end-to-end flow starts with the first run already over (`harness.mjs` writes `first-run.json`), unless it
passes `firstRun: "show"`.
