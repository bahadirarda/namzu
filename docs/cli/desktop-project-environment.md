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
  are not affected. **Off also revokes every folder the project was given**: each stays on the list as "Needs
  your approval", work started in them stops, and turning the switch back On does not bring them back until each
  is allowed again (**Allow**). While off, no folder can be given. The switch is kept in the project record
  (`project-records.json`) and written to `project-access.json` in the Desktop data folder for an older Namzu.
- **Folders Namzu can use without asking**. **Give access to a folder** (also on the project's folder chip and
  the No folder card, see [Projects without a folder](desktop.md#projects-without-a-folder)) opens the folder
  dialog from the main process, so a path never comes from the page, then shows the **consent** for exactly
  that folder: "Give this project access to a folder?", the path, that conversations in the project can read and
  edit files there and run commands, including in folders inside it, that the permission mode still decides
  each edit and command (in the default mode sending, merging, pushing, publishing and deleting still ask; a mode
  that asks less asks less here too), that the folder stays on this
  computer and the project's own files stay separate, and that it can be removed here any time, which stops work
  started in it. Nothing is given until **Give access**. A drive, the home folder or a system folder is refused
  outright, as is a file, a folder already listed, a folder inside a listed one ("a folder includes the folders
  inside it") and the project's own folder (always included); a folder that holds a listed one is refused until
  the smaller one is removed. A project holds at most 16 folders, its own included. Each row shows the folder, its
  path, **Default** when new conversations start there, **Needs your approval** with **Allow** when it was
  switched off, **Set as default** and **Remove**; the project's own folder has no Remove. **Remove** asks first
  ("Anything Namzu started in the folder from this project stops now. Namzu will ask before using it again,
  unless it is inside another folder you gave access to."): the conversations that were set to work in it stop
  and forget it, and the page says how many were running. A listed folder that no longer exists stays on the
  list, marked "Not found", and is left out of the engine's start.
  The list reaches the project's engine as `--add-dir` when the engine starts; a change made after that is
  handed to the engine at once for new conversations. A folder taken away (or "Your computer" turned off) also
  leaves conversations that are already open at their next message; a folder added later reaches them after
  the engine restarts (Advanced, Restart), and the page says so. A folder only removes the question "may I use this folder": it
  is read, edit and run-commands access (there is no read-only grant), the conversation's permission mode still
  decides each tool.
  A project with no folder (see [Projects without a folder](desktop.md#projects-without-a-folder)) has no
  project's-own-folder row: the page says "No folder yet." until a folder is given, and a conversation that uses
  none works in the project's own files.
  The extra folders live in the project record (`project-records.json`, `state` `active` or `revoked` per folder).
  `project-folders.json` (the list the **Edit project** dialog shows) is written in step with it, with the active
  folders only, and a folder added in the Edit project dialog joins the record as active: the two pages show the
  same list and new conversations reach it at once. A revoked folder is in the record alone; an older Namzu sees
  it as removed.
- **Default folder.** Where new conversations start: one of the folders on, or **Ask every time**. A folder
  project starts in its own folder unless another is chosen; a project with no folder makes the first folder it
  is given the default. With **Ask every time** (or a project with no folder, with folders and no default, such
  as after its default was removed) the first message of each new conversation asks "Which folder should this
  conversation use?" (the folders, and **Project files** for a project with no folder of its own); Cancel sends
  nothing and keeps the words. The folder chosen (or the default, when it is not the project's own folder) is
  kept with the conversation (`conversationFolders` in the record) and sent to the engine
  (`namzu/project/session-folder`, an optional engine method) before the first message and again after a
  restart; the model reads a short "Work folder:" block with that path in each request of that conversation.
  A conversation that already had a message when a folder was given stays in the project's own files.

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
