---
type: Design
title: Programs Namzu fetches by itself
description: How the CLI gets a program the computer lacks (a portable Git on Windows, Chromium for the browser tools, the computer use driver) without a command typed or a question asked, and where each one lives.
resource: packages/sdk/src/utils/toolchain-provision.ts
tags: [cli, installer, toolchain, requirements]
status: draft
generated:
  by: namzu/zero-setup
  at: 2026-12-06
---

# Programs Namzu fetches by itself

A person who installs the CLI should not have to install anything else for a feature to work. Desktop carries
what it needs inside the installer ([Desktop toolchain](desktop-toolchain.md)). The CLI is an npm package, so
what is too big for npm, or has its own licence, is fetched the first time it is needed:

| Program | When | Where it goes | How big |
| --- | --- | --- | --- |
| Git (MinGit), Windows only | the first plugin fetch or managed worktree on a PC with no `git.exe` on PATH | `~/.namzu/toolchain/git/<version>` | about 50 MB |
| Chromium (Playwright's build) | the first browser tool use on a PC with neither Chrome nor Edge | Playwright's own cache | about 150 MB |
| The computer use driver (cua-driver), Windows | the first computer-use action (Desktop carries it already) | `~/.namzu/computer-use/cua-driver/<version>` | about 34 MB |

The rules are the same for each: a pinned version, checked against a SHA-256 before anything is used, fetched
only from the publisher's own address, one line saying what is happening, no question, and nothing added to the
system PATH (the folder is put on the PATH of the Namzu process alone).

## The fetcher

`provisionTool(pin)` in `@namzu/sdk` (`packages/sdk/src/utils/toolchain-provision.ts`) makes a pinned zip ready:

- A ready copy (`.namzu-ready` and the pin's proof file) is served with no network.
- The download resumes from a partial file with a `Range` request, and starts over when the server ignores it.
- The archive's SHA-256 must equal the pin's; a mismatch removes the partial file and installs nothing.
- It is unpacked into `<version>.staging` and swapped in, so a copy is either whole or absent. The system `tar`
  reads the zip (Windows 10 and later carry it).
- A lock file shared with other processes (`<version>.lock`, the same protocol as every Namzu lock: a dead owner's
  lock is taken over, a live owner's is waited for) means two Namzu processes fetch it once.
- Every step is a `ProvisionEvent` (`preparing`, `downloading` with bytes, `verifying`, `unpacking`, `ready`,
  `failed` with plain words), also written to `toolchain/<name>/status.json` for Settings to show.
- Offline, or a refusing server, gives one sentence that names the host and says to check the internet connection;
  what arrived stays for the next try.

`ensureGit()` is the first user: on Windows with no `git.exe` on PATH it provisions MinGit (the same build and
hashes Desktop packs; `scripts/check-toolchain-pins.mjs` holds the two to one another) and puts its `cmd` folder on
this process's PATH. The plugin fetcher and the managed-worktree driver call it before they start git. MinGit is
GPL-2.0, so it is only ever a separate download; the progress line carries the licence note and the place the
source is published.

## Chromium

`@namzu/browser` tries an installed Chrome or Edge first. With neither, the first launch finds Playwright's
Chromium missing, says in one line that it is downloading its own browser (about 150 MB, once), runs the pinned
`playwright-core` installer and starts again. If the download fails, the error says so and names `namzu browser
install`, which stays as a manual way. `NAMZU_BROWSER_AUTO_INSTALL=off` (or the `autoInstallChromium: false`
option) keeps the earlier behaviour: an instruction instead of a download.

## What is not fetched

Local speech models and packages are out of scope here. The Pal computer needs Windows features and a restart, so
it stays one consented flow. LibreOffice, poppler and ffmpeg are not dependencies: pages of a PDF render with the
document Python, and spreadsheets read in JavaScript.
