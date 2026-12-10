---
type: Guide
title: Project settings in Desktop
description: The Project settings dialog (General and Memory), where each setting is stored, what it changes for new conversations, and what Desktop leaves out.
resource: packages/desktop/src/renderer/project-settings-dialog.tsx
tags: [cli, desktop, projects, settings, memory]
generated:
  by: namzu/desktop-project-settings
  at: 2026-12-06
---

# Project settings in Desktop

Open it from a project's menu in the sidebar (**Project settings...**). It is a dialog with a section
list on the left: General, Memory, Environment, Usage and Advanced. The section list is the static
registry `PROJECT_SETTINGS_SECTIONS` in `renderer/project-settings-sections.ts`; an unknown section id
opens General. Anything can open the dialog with `openProjectSettings(projectId, section?)`
(`renderer/project-settings-open.ts`).

## Where it is stored

Per-project settings are one file, `project-settings.json`, beside `projects.json` in Desktop's data
folder (`main/project-settings-store.ts`). Writes are atomic, a damaged file is moved aside as `.bad`,
and a removed project keeps its entry so that adding it back restores its settings. The keys, and the
one part of the app that writes each:

| Key | Written by |
|---|---|
| `icon`, `brief`, `models`, `autoContinue` | General and Memory (this page) |
| `pinned`, `archived` | the project row (`archived` is also the General **Archive** button) |
| `primaryFolder`, `extraFolders` | the Edit project dialog |
| `paused` | Advanced |

The host methods are `projectSettings(projectId)`, `updateProjectSettings(projectId, change)` (a key
set to `null` is cleared; an unknown key or a value of the wrong shape is refused whole) and
`archivedProjects()`. A change reaches every window as the `project-settings` event.

## General

- **Name and icon.** The name is the project's name (the same rename the sidebar does); the icon is one
  of ten glyphs in one of nine colours.
- **What do you want to work on?** A note of up to 8,000 characters (`brief`). A paste over the limit is
  cut, and the counter shows `n / 8,000`. It is stored with the project, and the app tells the engine
  (`namzu/project/context`) whenever it changes and before each new conversation. The engine adds it
  to every request of a project conversation as request-only context as a short "Project goal:" block:
  the model reads it, it is not a message you sent, and it is not kept in the conversation's history.
  A change applies from the next turn. A Pal and a no-project chat never get one.
- **Models.** **Main model** is the model a new conversation in this project starts on (`models.main`,
  saved as `provider/model`). It is read only when a new draft is made, so a running conversation
  never changes, and the conversation's own picker still overrides it. A model that is gone falls back
  to the app-wide choice. Each picker's first entry is **Default**, which clears the choice; while
  nothing is chosen the button names the model in effect (`Default (<model>)`). **Helper agents** is
  the model and effort of the agents a conversation starts (the `Agent` tool, teammates, a workflow's
  agents) when the call names none; an agent file that pins a model, or a call that names one, wins.
  It is read as a conversation opens, so it applies to conversations opened or reopened after the
  change; `NAMZU_SUBAGENT_MODEL` and `NAMZU_EFFORT_LEVEL` in the engine's launch environment win over it.
- **Archive project.** Hides the project from the sidebar; conversations and files stay. The project
  that is open stays visible while it is open. For an archived project this row reads **Unarchive
  project** with an **Unarchive** button.

All five pages are built from the same groups (a bold heading, a muted line, the control at the right,
a divider between groups), and a short choice (Environment's computer switch, the helper effort) uses
the drop-down of the rest of Settings, never a native select. The name and the icon are one field.
Usage with nothing counted shows one panel, "Nothing counted yet".

**The gear.** A settings gear first in the header row of a project conversation (the project home
included) opens this dialog, the same as **Project settings** in the project's menu.

## Memory

- **Project instructions.** The project's `AGENTS.md`, up to 16,000 characters
  (`main/project-instructions-file.ts`, the one writer). A save names the version read and is refused
  as `changed` when the file moved on since; a link or a folder in the file's place is shown as locked
  and never written through. The new-project form keeps its shorter limit.
- **Auto memory.** Reads what the engine saved for this project (the same host methods as Settings,
  `savedMemories`, `readSavedMemory`, `updateSavedMemory`). The first row stands for the generated
  `MEMORY.md` index every conversation reads (active memories only); **Memory files** lists every
  memory that is not retired, newest first, with the existing editor (edit, delete) behind **Open**.
  Empty: "No other files yet."
- **Tell Namzu what to change or remove.** Starts a new conversation in the project with the text
  `Please update project memory files. What to change: <your words>` and opens it. Namzu's own tools
  make the edit; Desktop never edits the files. The box is off while the project is paused or archived.

## Left out

- **Continue conversations automatically when usage limits reset.** Not built. A provider's usage-limit
  error carries no reset time in the error the Desktop host receives (the engine reports it as a
  hint); the reset times Desktop knows come from the separate limits feed, not from the stopped
  conversation. Without a real time, a timer would guess, so the switch is absent.
- **Coordinator.** The project's own chat (its Overview conversation) is the coordinator (see [Project overview](project-overview.md)); **Main model** and **Helper agents** are the project's own model settings and sit beside it.
- **New memory file.** The engine has no call to create a memory by hand, so there is no button for it.
- **Cloud environment, repositories in every thread, debug access, sidebar sections.** Namzu runs no
  cloud environment, clones nothing per conversation, has no safe project-to-project read and no user
  sidebar sections.
- **A list of archived projects.** There is none yet; the project stays reachable while it is the open
  one, and Project settings > General > **Unarchive** restores it.
