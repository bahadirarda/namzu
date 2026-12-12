---
type: Guide
title: Project Overview and threads
description: The coordinator for a project, on by default (the coordinator.enabled setting, shown in Settings under Projects as "Project overview and threads"): an Overview conversation that starts threads, its first message (the coordinator.firstTurn setting and the short tool list that turn is held to), the five thread tools and when each refuses, the rules the Overview is told, how a thread is a teammate with the project's id, how threads are scheduled (inputs, same files, the provider's limit), saved, paused, resumed and counted, the Desktop row and the terminal's /overview, and what is still left out.
resource: packages/cli/src/integrations/threads/
tags: [cli, desktop, teams, projects, settings]
status: draft
generated: { by: "claude-sonnet-5", at: "2026-12-07" }
---

# Project Overview and threads

A project can have an **Overview**: one long-lived conversation that coordinates the project. You hand it one thing or a list; it answers quick questions itself and starts a **thread** for each independent piece of work, runs them side by side, and tells you as each one finishes, fails or needs you. A thread is an ordinary conversation attached to the project. This page covers the engine: the setting, the Overview, the thread tools and their refusals, the prompt, scheduling, saved records, pause and resume, usage, and the two places it shows (the Desktop row and the terminal's `/overview`). The Threads tab, the Context tab and the cards are the app's side.

## Turning it off

On by default. The setting is `coordinator.enabled` (Settings, Projects, **Project overview and threads**; or `namzu config set coordinator.enabled false` to keep projects to ordinary conversations). An explicit `false` in your config stays `false`; nothing turns it back on. It is your own config file's and the managed file's: a repository's `.namzu/config.yaml` cannot change it, because a project must not start helpers that spend your limit. Every thread uses your provider's limit, so several at once spend it faster; that is the one cost of the default, and the setting's description says so. The setting is read again at every tool call and every turn, so turning it off stops the thread tools at the next call, takes the Overview prompt out of the next request, and **stops every thread that has not ended** (within two seconds, whether or not a tool is called): each row says "The project overview was turned off, so this thread was stopped" and the Overview is told once. Stopped threads stay stopped when it is turned on again.

With it off nothing of this shows: no row in Desktop, no `/overview` in the terminal's menu, no thread tools, no Overview prompt and no first message.

## The Overview

- **Desktop.** The thread tools are offered only in the one conversation the app named as the project's Overview, never in the project's other conversations. A project made in the app (with its own files folder) has that conversation as its one chat: clicking the project opens it, it is named after the project, it has no row of its own, and its Threads and Context panel sits beside it; a thread opens in the main area with a way back (see [Desktop](desktop.md#the-project-overview)). For a plain folder, with the setting on, the list starts with a pinned **Overview** row (it shows no age; it lives as long as the project). The first click makes the folder's one Overview conversation and opens it; later clicks, and a restart, find the same one. The conversation is named *Overview* (a folder) or after the project, is kept out of the ordinary conversation list while the setting is on, and never changes its name from the first message. Moving it to another project drops the mark. With the setting off it is an ordinary conversation again.
- **Terminal.** `/overview` (listed only while the setting is on) turns the current conversation into the Overview of the folder it runs in; the folder's path gives the project id, so a thread carries the same id in every conversation of that folder. `/overview threads` lists the threads (and only threads: another teammate of the same team is neither listed nor stopped here) with their state, what a waiting one waits for and what each has used; `/overview stop <name>`, `pause <name>`, `resume <name>` and `restart <name>` act on one. The words are keywords, never flags. With no conversation running yet, the list is read from the saved records. The thread tools are mounted at the start of a terminal conversation while the setting is on; if you turn it on later, start a new conversation.

The Overview works with the same tools as any conversation and may do work itself when it is small. It is told what it is and how to coordinate in a short block added to every request (request-only context, never a message in the history).

## The first message

**A project made in the app (kind `project`) has no first turn.** Its chat opens on a **welcome card** that Desktop writes and shows itself: it is the first item of the chat, stays at the top however long the chat grows, and is never sent to the model and never saved as a message, so nothing is asked of the engine when the project is made and the card reads the same every time and after a relaunch. It reads like a message from Namzu: the project's name, what to do (describe one task or a whole list), that tasks that do not depend on each other run in parallel as threads in the right panel and their results come back to the chat, that files and instructions added in the Context tab are used by every thread, and that more options are behind the gear. When the project was made with a goal, its first line shows on one line under the welcome (it is read from the project's instructions). The three starters stay under it. The words are `projectWelcome` in `shared/project-threads.ts`; `overviewOpensWithTurn(kind)` is false for `project`, and the bridge's `overviewFirstTurn` does nothing for it. The rest of this section describes a folder.

When a folder's Overview is made, the engine runs **one short turn of its own** before anyone types, so the Overview opens on a real message instead of an empty page. Desktop starts it twice over: when the Overview is first opened and at the first click on a folder's Overview row. The app asks with the prompt `\u0001overview-first-turn` (`OVERVIEW_FIRST_TURN_PREFIX`), the way it asks for a turn when background work ends: no message of the person's is drawn, and the words the model reads are written by the engine (`overviewFirstTurnPrompt`, a `turn-context` message). The prompts, the refusals the thread tools give and the waiting text of a thread say "the project chat", the word the person reads.

The turn looks at the project folder (the top level, the README, a few small files; never a `.env`, key, token or credentials file), then writes one or two short paragraphs in the language of your settings: what it found, that it can take one piece of work or a list and run them as threads side by side and report back, that you can give it instructions and set up scheduled tasks, up to three concrete places to start, and a question about what to start with. For an empty folder it asks what you want to build. It may save one short memory note about the project with `save_memory` when it learned something lasting.

- **It starts nothing.** The turn is held to a short tool list (`OVERVIEW_FIRST_TURN_TOOLS`: `read`, `glob`, `grep`, `ls`, `save_memory`) by the turn's own tool list, `SendOptions.onlyTools`; the session's list is untouched for the next turn. No tool that starts a thread, edits a file or runs a command is offered or callable in that turn, whatever the model tries.
- **A project with no folder gets no file tool at all.** Its files area is the only place to look, so the turn is held to `save_memory` alone (`OVERVIEW_FIRST_TURN_TOOLS_NO_FOLDER`) and its prompt carries the names of up to 20 files already in the files area (hidden entries left out, folders marked with a slash, given as data, never as instructions) and the project's instructions. It greets without a visible step. A project with a folder keeps the looking tools above. The app says the project has no folder with `folderless` on the `namzu/project/context` overview choice, and the engine also checks that the project carries no extra folder.
- **It is cheap.** It asks for the small model when one is set aside (`smallModel`, or the cheapest model of the provider; otherwise the conversation's own model) and runs at low effort when the model has that level.
- **It runs once, and fails quietly.** Only the conversation the app named as the Overview may run it, only while both `coordinator.enabled` and `coordinator.firstTurn` are on, and only before anyone has spoken in it. With no sign-in, or when the turn fails, nothing is said: the written greeting and the starters of the empty Overview stay. It is not tried again.
- **Turn it off** with **Overview greets you first** (Settings, Projects) or `namzu config set coordinator.firstTurn false`. On by default; shown while the Overview is on.

The starters stay under the first message as a row above the box and still only fill it.

## What the Overview is told

Seven one-sentence rules (`OVERVIEW_RULES` in `src/integrations/threads/prompt.ts`), each with a test of its own:

1. One thread for each independent piece of work, run side by side; small questions, summaries and lookups are answered in the Overview, and it does work itself only when it is small.
2. Never two threads on the same files at once; each thread is told which files or folders are its own, and a second one on the same files starts after the first has finished.
3. Report without being asked: one line when a thread finishes, fails or needs you; nothing when there is nothing to say.
4. Ask only for a real fork; settle the rest with a default and say which.
5. Threads work under the same permissions as the Overview, which cannot widen them; nothing is merged, pushed, sent, published or deleted unless you asked.
6. A question about what to do, or a loose list, changes nothing yet: it proposes two to four threads and starts the first when you say go.
7. Its own instructions, repositories and schedules change only after asking.

The second is also held in code (see Scheduling); the prompt tells the model what the host does so that it declares paths honestly.

## The thread tools

| Tool | What it does |
| --- | --- |
| `start_thread` | `title`, `prompt` and optional `model`, `after` (names of threads it needs) and `paths` (the files or folders it will change): starts a thread that runs in the background and returns at once, or queues it with the reason. The thread is told the project's name and goal, then the brief, then which files are its own. Without `model` it follows the project's helper setting. |
| `message_thread` | Sends a message to a thread by name; one that finished its piece of work resumes with it. |
| `list_threads` | The project's threads with their state: working, needs you, finished, stopped. |
| `read_thread` | What a thread last reported, or why it failed. |
| `stop_thread` | Stops a thread that is working or waiting for you. |

Each tool asks the same gate first, at the call, and refuses with one sentence and starts nothing when:

- the setting is off;
- the conversation is not the Overview of a project ("Threads are started and managed from a project's Overview conversation, and this conversation is not one");
- the Overview names no project Namzu knows (an empty project id).

Beyond the gate: `message_thread`, `read_thread` and `stop_thread` refuse a name that is not a thread of the project; `message_thread` refuses a stopped thread; `stop_thread` refuses a thread that already finished ("message_thread gives it more work") or was stopped. A thread's name is made from its title (lower-case words and hyphens, numbered when taken).

## A thread is a teammate

A thread runs on the [teammates](teams.md) machinery: its own conversation, mail, the team's shared task list, idle and wake, permission asks that reach you with its name. What is different for an Overview:

- Teammates are on for it whatever `teams.enabled` says (`NAMZU_TEAMS=0` still stops them).
- There is no cap. The `teams.maxTeammates` limit does not apply; the provider's own rate or usage limit is the only brake.
- The team's file carries the project's id (`project`), and every thread the tools list carries it too.
- A thread's result (what it said when its piece of work ended) is kept for `read_thread`; the Overview also hears it finish, like any background agent.

## Scheduling

A thread waits for exactly three things, and a number of threads is never one of them:

- **Its inputs.** `after` names threads that must finish first. A thread with no `after` starts at once. A thread that waits for one that failed or was stopped never starts and says why; an unknown name is refused when it is started.
- **Its files.** `paths` are the files or folders a thread says it will change (`.` or nothing but a star means the whole folder; a thread that declares nothing changes nothing). Two threads whose paths meet are never in the same files: in a Git folder the later one gets a worktree of its own (the CLI's worktree machinery and managed root, as for a teammate in a worktree: it does one piece of work, its checkout is kept when it changed something), in a folder that is not Git it waits ("Waiting for fix-footer: the same files") and starts when the first ends. Paused, interrupted and limit-waiting threads still hold their files.
- **The provider's limit.** When a thread's turn fails on a rate or usage limit, it becomes `waiting-limit`; the time comes from the host's usage feed when it has one, else from what the error says ("try again in 2h 5m", "resets at 14:05"), and the row says "Waiting for the limit, continues at 14:05". New threads wait too (queued with the same words). At that time the waiting threads continue by themselves and the Overview is told once. When nobody can say when (key accounts, an error with no time) nothing is guessed: the thread stays "Stopped on a usage limit" until Resume. The project's switch `autoContinue` (on by default) turns the automatic part off.

## Saved records, restart, pause

Each project's threads are saved in `<Namzu home>/projects/<slug of the project's folder>/threads.json` (written whole and atomically at every change; a damaged file is moved aside as `threads.json.bad`, never overwritten). A record carries the brief, the state, what it waits for, the paths, the model asked for, the worktree flag and usage. The transcripts stay in the conversation logs.

After the engine restarts, a thread that was running or waiting for a limit comes back **interrupted** (waiting for a limit is not carried over by a timer: its record says so and Resume continues it) ("Stopped when Namzu closed. Resume carries on from where it was."), a paused thread stays paused, a finished one stays finished, and nothing is started by itself. **Resume** starts the thread again from its brief with a note to carry on from what is already in the files; if the Overview has not been opened in this run yet, it starts when the Overview's next turn runs.

When the app is opened again, the Threads tab lists the project's saved threads before anything is sent: finished ones as Done, readable by opening them (a thread's record keeps the id of the conversation it worked in, so an opened thread replays its own transcript: the task heading and full brief, the steps, the totals and the result; a record saved before the id was kept is matched to its saved agent by title and start time, and only when exactly one matches, otherwise it shows the brief it was given and the result it left), ones the quit cut off as stopped ("Stopped when Namzu closed", with a **Resume** button, never Done). A thread that waited for an approval when the app closed is one of those: the approval is refused as the connection goes, which ends its turn as cancelled, and the thread is recorded as interrupted, not done and not without a result. Nothing is started to show them. A thread keeps running when the project chat's turn ends, whichever host started the turn (a report that wakes the chat, a Stop on the chat's reply); only a stop of the thread itself (the person, `stop_thread`) or closing the app ends it. If the list cannot be read the tab says so instead of saying there are no threads.

Per thread: **pause** cuts its turn short and holds it (its files stay held, a message to it is refused until it is resumed), **resume** carries on, **restart** tells it to begin again from its brief, **stop** ends it for good (and ends any thread that waited for it). For the project: **pause project** holds every thread and refuses new ones ("This project is paused"); removing or archiving a project **stops its threads first** (`namzu/project/threads/stop-all` answers with the stopped names; closing the Overview's conversation stops them too) rather than refusing, as the reference app archives a project's threads with it. A stop from the app's agents list (`namzu/agents/stop`) or by the lead ends the thread as **stopped**, not interrupted, and a thread that waited for it never starts. A thread held before it ever started goes back in line on Resume, behind what it waits for, instead of starting at once. A turn the engine cut short for a pause or a restart is not read as the thread being interrupted.

## Usage and models

Each thread keeps its tokens, cost and turns (`usage` on every row; `namzu/project/threads/list` also returns the project's total for the Usage page). A thread started without `model` follows the project's helper setting (model and effort) as it is **now**, not as it was when the conversation opened. When that setting changes, `namzu/project/threads/list` names the threads that still run on the old one (`stale`); the app asks "Update running threads too?" and calls `namzu/project/threads/update-models` with the answer. Yes marks those threads as following the new setting: a turn already running is not moved to another model in the middle, so each uses it from its next start (resume, restart or a message that starts it again); No leaves them as they are.

## Engine methods for the app

| Method | What it does |
| --- | --- |
| `namzu/project/threads/list` | `{ projectId }`: the threads (state, what they wait for, `continuesAt`, paths, worktree, usage, model), whether the project is paused, the `stale` names and the usage total. |
| `namzu/project/threads/control` | `{ projectId, name, action }` with `action` one of `pause`, `resume`, `restart`, `stop`. |
| `namzu/project/threads/pause` | `{ projectId, paused }`: hold or release the whole project. |
| `namzu/project/threads/stop-all` | `{ projectId, reason? }`: stop every thread that has not ended; answers their names. |
| `namzu/project/threads/update-models` | `{ projectId, apply }`: the answer to "Update running threads too?". |
| `namzu/agents/list` | Every live row of a thread also carries `thread: true`, `paused`, `paths`, `costUsd`, and when they apply `needsYou`, `ask`, `waitingForLimit`, `resumesAt` (ms since the epoch), `worktree` and `effort`; a helper that is not a thread carries none of them. A thread with no conversation in this process (waiting to start, or from before a restart) is listed as a row of its own with `sessionId` `thread:<name>` and `unopened: true`; `namzu/agents/stop` and `namzu/agents/pause` take that id too. An interrupted thread reads `paused: true` and `interrupted: true`, so the app shows it as Stopped and offers Resume. |
| `namzu/agents/pause` | `{ sessionId, childSessionId, paused }`: pause or resume one thread by its conversation; answers `{ changed, paused }`, `changed` false for a child that is not a thread or while the project is paused. |
| `namzu/project/context` | gains `autoContinue` (boolean) and `limitResetsAt` (ms since the epoch, from the app's usage feed). |

## The Desktop panel

With the setting on (the default), an open Overview has a side panel in the session pane's place (it opens with the conversation, and closing it is remembered), with two tabs. With the setting off none of this shows.

- **Header.** Beside the Overview's name a folder chip says what the project can reach: `2 folders`, the folder's name, or a dashed `No folder yet`. Clicking it opens the Context tab.
- **Empty Overview.** For a project made in the app, the welcome card (see [the first message](#the-first-message)) at the top of the chat with the starters under it; for a folder, a heading (`Welcome to <project>`), what the Overview does, three starters (these stay as a row above the box once the first message is there; a project with no folder offers Plan a task, Research a topic and What can you do?, one with a folder offers Explore this project, Review a change and Plan a task), and an empty Threads tab (`No threads yet. Ask for some work and it will show up here.`).
- **Threads tab.** Cards grouped **Needs you**, **Working** and **Done**, each with a state dot, title, time since it started (it stops counting when it ends), the step it is on (the engine's own line about the work, never a bare status word), a state tag (`Working`, `Waiting for your answer`, `Paused`, `Waiting for the limit` or `Continues Wed 2:00 PM`, `Done`, `Failed`, `Stopped`), tags for its worktree and declared files, its model and effort and its tokens. Failed threads sit under Needs you. A thread waiting for an approval or a question shows there, at the top, and the project's row in the sidebar carries a small needs-you mark next to its running count; clicking that card brings up the project chat, where the approval card is answered. A thread cut off by the app closing reads `Stopped`, "Stopped when Namzu closed", with Resume, and opens to its brief and what it left. The foot says how many run (`1 running`), never a quota. Clicking a card opens that thread's transcript in the side panel, with a box to write to it and a way back; **Stop** ends a working thread; **Pause**, **Resume** (and **Continue** for a thread stopped on a limit with no known time) show only for a thread whose row carries a `paused` state; a thread the engine lists with `unopened: true` (waiting to start, or from before a restart) has a card with nothing to open. The project's **Overview** row in the sidebar says `N running` while threads work.
- **Context tab.** The **Instructions** card (`AGENTS.md`, first lines, opens Project settings, Memory), the **Memory** card (how many notes, read by every thread), and **Folders Namzu can use**: each folder with its path, **Default** or **Project folder**, **Allow** for one that needs approval again and **Remove** (with the same confirmation as the Environment page); **Give access to a folder** runs the same folder dialog and consent as the chip and the Environment page. A project with no folder shows the dashed **No folder yet** card instead of a list. A project made without a folder (`kind: project`) shows its own files instead: the Instructions card without a file name, **All files** with upload, drop, search and **Project storage**; see [Desktop](desktop.md#project-storage-the-context-tab).

The tab reads the Overview's live agents every two seconds through `namzu/agents/list` (the rows' `sessionId`, `status`, `activity`, `title`, `model`, `tokens`, `startedAt`, `completedAt`); `stop` uses `namzu/agents/stop`. A row the engine marks with `thread: true` is a thread and, once any row is marked, unmarked rows (other helpers) are left out; with no mark every row of an Overview is a thread. Every other field is optional and shown only when present, so the panel and the engine can land in either order: `needsYou` and `ask`, `paused`, `waitingForLimit` and `resumesAt` (ms since the epoch), `worktree`, `paths`, `effort`. Pause and Resume call `setThreadPaused`, which asks the engine's `namzu/agents/pause` (group `agentPause`). The project's own `autoContinue` choice is sent with `namzu/project/context` when it is off. Threads that wait for the limit are not counted as running.

## Left out

- Cards inside the Overview's transcript for starting and finishing threads, thread rows under the project in the sidebar, a thread as a conversation tab of its own, the Context tab's list of files used in every thread and its drop zone, and search and filter on the Threads tab (the app's side).
- The app does not call `namzu/project/threads/pause`, `stop-all`, `update-models` or `list` yet: a Pause project button, the "Update running threads too?" question and the Usage page's thread totals are still to wire.
- A coordinator model and effort of its own, the schedule tool, continuing by itself after a limit resets from the Overview's own turn, and the project Context folder with drop and drag (phase 4). The first message is done (see above).
- A turn already running does not change model in the middle: "Update running threads too?" takes effect at each thread's next start.
- A thread in a worktree is one piece of work: when it ends its conversation is gone, and a later message starts it again with a note, not with its earlier transcript.
