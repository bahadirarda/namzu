---
type: Guide
title: Project settings, Environment, Usage and Advanced
description: What the Environment, Usage and Advanced pages of Desktop's Project settings change, where each value is kept, and what is left out on purpose.
resource: packages/desktop/src/renderer/project-settings-environment.tsx
tags: [cli, desktop, projects, usage, pause]
status: draft
generated:
  by: process:projfeat-D
  at: 2026-12-06
---

# Project settings, Environment, Usage and Advanced

Three pages of the Project settings dialog. Each acts on one project only.

## Environment

- **Your computer** (On or Off). Off asks "Turn off access to your computer?" first. While off, a request from
  that project's conversations to use an app, the screen or a browser window is refused with a reason the model
  can read, also for a browser window the conversation had been allowed before the switch went off; other projects
  are not affected. The switch is kept in `project-access.json` in the Desktop data
  folder.
- **Folders Namzu can use without asking**. **Add folder** opens the folder dialog from the main process, so a
  path never comes from the page. A drive, the home folder or a system folder is refused outright, as is a file,
  a folder already listed and the project's own folder (always included). Up to 50 folders. The list reaches the
  project's engine as `--add-dir` when the engine starts; a change made after that is handed to the engine
  at once for new conversations, and the page says open conversations keep their folders until the engine
  restarts (Advanced, Restart). A listed folder that no longer exists stays on the list, marked "Not
  found", and is left out of the engine's start.
  A project with no folder (see [Projects without a folder](desktop.md#projects-without-a-folder)) has no
  project's-own-folder line: the page says "No folder yet." and that conversations work in the project's own
  files until a folder is added.
  The list is the same one the **Edit project** dialog shows (`project-folders.json`): a folder added on either
  page is on the other, and new conversations reach it at once.

## Usage

The tokens the project's conversations used, split as **Input** (the prompt without its cache share), **Output**,
**Cache write** and **Cache read**, with a stacked bar whose every piece is labelled and a table of
conversations with when each was made, its tokens and its share (shares add up to 100%). The figures come from
`turnTokens` in the `namzu/session/usage` notification, which the engine sends once when a turn ends, and are
summed in `project-usage.json`; a turn is counted once whatever happens. Turns still running are not included.
A conversation that has replies from before Namzu kept this record has no figures, and the page says so.
Sub-agent work is not split out yet.

## Advanced

- **Pause project** asks first, then stops the project's engine. The project takes no new conversation and no
  message ("This project is paused. Resume it in Project settings, Advanced."), its conversations stay readable,
  and it stays paused across a restart of Namzu. Pausing is refused while a reply or a question is open.
  **Resume** starts the engine again.
- **Restart Namzu** asks "Restart Namzu in this project?" ("Any answer in progress will be interrupted."),
  then uses the ordinary project restart, and is unavailable while the project is paused.

## Left out

- Cloud environment and repositories in every thread: Namzu runs neither.
- Debug access for another project: there is no safe project-to-project read, so none is offered.
