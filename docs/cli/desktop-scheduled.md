---
type: Guide
title: Scheduled tasks in Desktop
description: The Scheduled page of Namzu Desktop - the sidebar button and its mark, the task list and its cards, the empty state and templates, a task's detail page, the four actions and what they refuse, and how a task is made and edited.
resource: packages/desktop/src/renderer/schedule-page.tsx
tags: [cli, desktop, schedule]
status: stable
generated: { by: human:bahadirarda, at: 2026-11-30T00:00:00Z }
---

# Scheduled tasks in Desktop

Desktop shows the tasks that `namzu schedule` keeps and lets you pause, resume, run and delete them.
Tasks run while Namzu is open, including when the window is closed to the tray. If you enable start at
sign-in, scheduling starts when Namzu starts. The optional [schedule service](scheduler-service.md)
also runs tasks while Namzu is closed. Desktop skips starting its scheduler in Safe Start.

Desktop and the service use the same job files, ownership lease and run history. Desktop waits when
a service for the same Namzu home is answering. Restarting Desktop uses the same catch-up rules
and preserves the record of which times have already run.

The Windows installer includes the scheduler in its bundled command line. Run `namzu schedule` commands
from Desktop's terminal even on a machine without a separate Namzu or Node installation. Running
`namzu schedule service install` from that terminal registers the bundled runtime with Windows Task Scheduler; the task starts `Namzu.exe --schedule-daemon` (in the versioned layout the stable launcher, which runs the current version's app; otherwise the app handles the switch before anything else), never PowerShell. A task made by an earlier version in the PowerShell form is
moved to this one when Desktop starts. **Repair** registers the same form.

## The entry

A row named **Scheduled** (a clock) stands in the sidebar's top navigation group, right under **New conversation**
and before the Pals and Projects sections (and a clock button in the collapsed rail). It is drawn only after the
engine has answered the schedule reads, so an older engine or a Pal's window never shows it. A dot on it says a run
waits for you, a task is held, or a task paused itself after failures. It reads the list every 30 seconds and when
the window comes back into focus, and every 5 seconds while the page is open.

The title bar’s **Go back** arrow returns to the previous conversation or project screen. **Go forward**
returns to **Scheduled tasks**.

## The list

The page is a serif title, **Scheduled tasks**, then the text tabs **Yours** and **Templates** (the open one is
underlined), the search, filter and sort buttons and **New task** with a menu. A line about running while Namzu is
closed appears only when it matters (see [Background runs](#background-runs)).

- **Search** matches a name or a folder regardless of case or accents. The letters I, İ, ı and i all match
  each other, so `iş`, `RAPORLARI` and `raporlari` each find `İş Raporları`.
- **Filter** offers All tasks, Active, Paused and Needs attention. **Sort** offers Next run
  (the default, with tasks that have no next run last) or Name.
- A **card** shows a tile (a warning or error colour for a run that waits or a task that failed), the name, a
  status chip (Active, Paused by you, Paused after failures, Held, Waiting for confirmation), Namzu's own chips
  (**Waiting for you**, **Script · 0 tokens**, **Script + agent**, **Gate**), the schedule in words with the folder,
  and the next-run and last-run lines. On its right: **Run now**, the switch, edit and delete. A click on the card
  opens its page; the controls do not.
- Completed and expired tasks are left out; the foot says "N completed tasks hidden · Show completed".
- **New task** opens a menu: **Create with Namzu** opens a new conversation with the request in the box, unsent, and
  **Set up manually** opens [the form](#set-up-manually).
- With no task the page shows a stopwatch, "No scheduled tasks yet.", **Set up manually**, a dotted rule and six
  templates in two columns (Daily briefing, Inbox triage, Meeting prep, Weekly review, Content ideas, Monitor a topic:
  Namzu's own text and schedule each, nothing tied to an account), each with an icon, its name, one line and its
  schedule. The **Templates** tab shows the same list. A template opens a conversation with its prompt and schedule.

## Background runs

Tasks always run while Namzu is open. Whether they also run while it is closed depends on the optional
[schedule service](scheduler-service.md). The page speaks about it only when at least one task is active, and says it
in one line with one button:

| State | Line | Button |
|---|---|---|
| Not installed | "Tasks run while Namzu is open, including in the tray, and not when it is closed." | **Also run tasks when Namzu is closed** |
| Installed and answering | "Tasks also run while Namzu is closed." | a quiet **Turn off** |
| Installed, waiting for Namzu to close | "Background runs are set up. They start when Namzu is closed; until then tasks run here." | a quiet **Turn off** |
| Installed, no daemon heartbeat | "Running when Namzu is closed is set up but not starting: <why>. Tasks still run while Namzu is open." | **Repair**, and **Turn off** |

With no task, or only paused ones, there is no line. "Answering" means the daemon (not Desktop's own scheduler) wrote
a heartbeat in the last 90 seconds. A daemon that started while Desktop owns the home waits on standby and writes its
own `schedule/daemon/standby-heartbeat.json` (Desktop's heartbeat never overwrites it); a fresh standby beat counts
as answering, and `namzu/schedule/service` then adds `waiting: true`, so the switch stays on and the line says why
nothing runs in the background yet. `namzu/schedule/service` adds `reason` to the answer while the service is
installed and silent: on Windows it asks Task Scheduler for the task's last result and words it (for example "Windows
refused to start it (access denied)"); other systems say nothing and the line leaves the reason out.

Background runs are on by default: the first time the list shows an active task (a task you created or one that was already switched on), Desktop installs the service once per run of the app, unless you turned **Also run tasks when Namzu is closed** off (`scheduleBackground` in the Desktop settings). A test copy of the app never installs an operating-system service on its own. If the service cannot start, the page says so in the line above.

The button does what its label says, checked. `namzu/schedule/service/set` with `enabled: true` installs the service and
then waits up to 15 seconds for the daemon's first heartbeat (a standby beat counts). If none arrives, it removes the
task again (jobs and history stay) and answers `ok: false` with "Background runs could not be started: <why>. Tasks
still run while Namzu is open." (the system's reason, or "the system did not start the background service in time"), so the page never claims a service that is not running. **Repair** sends `{ enabled: true, repair: true }`: remove,
install again, check. **Turn off** sends `{ enabled: false }`. The page reads the service again after each press and
whenever the window regains focus.

## Set up manually

**New task** > **Set up manually** (or the button in the empty state) opens a dialog, not a form in the page. Fields:
Name (saved as lowercase letters, digits and dashes, shown under the box), Instructions, Frequency (Once, Hourly, Daily,
Weekdays, Weekly, Monthly, Custom), Date (once), Time, Day (weekly), Schedule (custom: five fields), Folder (a project of the window,
or another folder through the native picker) and Files (**Read only** or **Can change files in the folder**) and Model
(**Same as new conversations**, or one of the connected services; shown when the app can list them). A task made here
runs on the model new conversations open on, a subscription sign-in included, even with no saved preferences file;
no refusal names a command-line flag. **Create** calls `namzu/schedule/create` with `name`, `prompt`, `when`,
`folder`, `access` and, when chosen, `model` (`provider/model`). The engine builds the task by the same rules as `namzu schedule add` (name, schedule,
folder, permission preset with unmatched calls parked) and writes it as **Waiting for confirmation**; the page then
opens the usual confirmation dialog with the exact text of what will run. Nothing runs before **Confirm**. A refusal
(a name taken, a schedule that does not parse, a folder that is not there) comes back as one plain line in the dialog.

## A task's page

**Scheduled tasks** goes back. The header has the name, its chips and schedule and next run, and the same four
controls. **Runs** shows the last run (status, times, tokens, calls refused, its summary, **Open session**).
**History** lists runs, skips, missed times and changes to the task, newest first, with **Show more**.
**Instructions** is the prompt (or says it runs a script). **Details**: When, Folder, Permissions (preset, rule
count, what a call no rule covers does, browser sites), Gate, Script, Budget, If it keeps failing, Tell me when,
Model, Made. A held task or one never confirmed has a banner with **Review and confirm**: it opens what the task will run, word for word,
and **Confirm** records the confirmation ([Confirming a task from Desktop](desktop.md#confirming-a-task-from-desktop)). In a
narrow window Details move above the sections.

**Open session** opens the run's conversation on the model the run used (kept in `schedule/run-models/<session id>.json`
when the run starts). If that service is signed out, the composer says "This task ran on <service>, which needs signing
in." with **Sign in** and **Switch model**, and a follow-up is refused with the same sentence; it is never sent to
another service. Choosing a model by hand there is the way to continue on another one.

**Open session** opens the run's conversation wherever the task works:

- A task made in a conversation with no project works in that conversation's own temporary folder. The run opens as a
  conversation under Recents (the folder is a chat, not a project), with its history and its folder in Files, and nothing
  asks you to add a folder. That holds after the chat itself was archived or removed from the window.
- A task in a folder that is a project in this window opens in that project.
- A task in a real folder that is not a project here says so and offers to add it as a project.
- A task whose folder is gone says that, and the run's result stays on the task page.

Only a folder that a task of the schedule works in is opened, and only a chat's own temporary folder (with the app's marker)
is trusted without asking, the way a new conversation's folder is. The same open serves a click on a run's notification.
Folders are compared as the app compares them everywhere on this page: slash style, a trailing slash and, on Windows, letter
case do not matter. A chat's temporary folder that a task works in is kept by the weekly clean-up of empty temporary folders
for as long as the task exists.

## Tasks per project

A task is tied to a folder, and a project is a folder, so the app matches them on the page: a task belongs to the project whose folder it works in (same folder with or without a trailing slash, any slash style, and on a Windows path any letter case; a link or shortcut to the folder is not followed). A task that works in no folder (`workspace: none`) or in a folder that is not a project in this window belongs to **No project**. Nothing is stored on the task for this, so moving a project's folder moves its tasks with it.

- **Project settings ▸ Schedules** lists the project's own tasks with their status, schedule, **Run now** and the on/off switch (pause and resume); a row opens the task on the Scheduled page. **New scheduled task** opens the same form as **Set up manually** with the folder fixed to the project (shown, not chosen) and the task then waits for confirmation on the Scheduled page. An empty project says "No scheduled tasks in this project"; a failed read says "Couldn't load scheduled tasks. Try again." with **Retry**.
- **The Scheduled page** has a project choice beside search: **All projects** (the default), each project, **No project**. A project with no task shows "No scheduled tasks in this project" and **New scheduled task**; **Create with Namzu** from a project's view names its folder in the request.

Code: `renderer/schedule-project.ts` (`projectIdForFolder`, `jobsInScope`), `renderer/project-settings-schedules.tsx`, `renderer/schedule-page.tsx`. Proof: `src/renderer/schedule-project.test.ts`, `e2e/project-schedules.test.mjs` (seeded by `e2e/project-schedules-seed.ts`).

## The actions

Each goes through the command line's own lifecycle functions ([Scheduled jobs, four actions](desktop.md#scheduled-jobs-four-actions)),
so the rules are the terminal's:

- The **switch** pauses an active task and resumes a paused one. It is off and says why for a task that is held,
  waiting for its first confirmation or finished: confirm it first with **Review and confirm**.
- **Run now** asks a running scheduler to start the task. It is hidden for a held or unconfirmed task and off while
  a run goes or waits. Desktop normally handles the request. If neither scheduler is answering, a notice says so and points at "Also run tasks when Namzu is closed".
- **Delete** asks first ("Delete “name”?"; its run history stays in Sessions). A task with a run going or waiting,
  or a result still being delivered, is refused until that has finished.
- A refusal is a notice with one plain line, never a silent failure.

## Asking Namzu to schedule something

In a Desktop conversation the model has the same `schedule` tool as the terminal. Whatever it proposes is drawn as
a **card above the message box**, where an approval is, and nothing is saved until you press **Confirm**:

- The card lists what the task will do, all of it computed by the engine from the job it would save, never from the
  model's words: **Name**, **When** (with the first run), **Folder**, **Runs** (the model, or a fixed script, or a
  script that decides whether the model runs), the **Prompt**, **Script** and **Gate** exactly as they will run,
  **Permissions** (how many rules, what a call no rule covers does, where it runs, whether it reaches the network,
  the rules themselves under "Show the N rules"), **Budget** and **Expires**. Warnings (a time zone the model chose,
  a prompt that looks like an instruction to the scheduler, a folder outside the conversation) are in the warning
  colour. "Show everything Namzu will save" opens the whole confirmation text, with hidden or control characters
  shown as `\u{CODEPOINT}`, nothing cut.
- **Cancel** (Esc) saves nothing and takes the focus when the card opens, so a stray Enter cannot confirm. **Confirm**
  ignores a click that lands just after the card appeared. A change to an existing task (`update`) is the same card
  titled "Save the change to …", with a **What changes** block first (one `-` or `+` line per difference from the task as it stands, computed by the engine as the terminal's change screen does) and a "(changed)" mark on the rows it touches.
- The card is a question the engine asks the person, not a permission request: no permission mode (Auto included), no
  "allow for this conversation" given earlier, and no text from the model or a tool can answer it. Each proposal asks
  again; an earlier Confirm covers nothing. If the turn stops or the wait runs out, the card closes and nothing is saved.
- Deleting or resuming a task at the model's request is a plain two-choice question, not a card; pausing needs none.
- After Confirm the card is replaced by a line, **Scheduled task "name"** with **Open in Scheduled**, which opens the
  task's page. The task is saved by the same code as in the terminal and records `tool-confirmed` as who confirmed it.

Only a conversation that can show the card has the tool: Desktop and the terminal. Desktop names the capability `namzu/schedule-card` at `initialize`; an app that does not (an older Desktop with a newer engine) never gets a model with the tool, because it would show the question as two buttons with none of the job on it. `namzu exec` and `-p`, `drain`, a
scheduled run, another ACP client and a Pal's conversation do not (`HOSTS.*.mountsScheduleTool` in
`config/session-options.ts`). The session loops, timers and wake-up of the terminal are not mounted in Desktop. Like
the terminal, the tool is listed by name and loaded on request (`search_tools`).

## Making and editing a task

**Set up manually** is the form above. **Create with Namzu**, a template and **Edit** (and **Edit instructions**) each open a new
conversation with the request in the box, unsent: a template carries its own prompt and schedule, **Edit** names the task
and asks what should change. The model's proposal comes back as the card above, and the change is confirmed there.

## Where it is

`renderer/schedule-page.tsx` and `schedule-page.css` draw the page; `schedule-model.ts` holds every rule that is a
plain function (chips, lines, order, which controls a task gets, templates, the detail rows); `schedule-store.ts`
keeps the one snapshot the button and the page share. The card is `renderer/composer-schedule-review.tsx` (its words in `schedule-review-card-model.ts`), the line after Confirm is `schedule-created-card.tsx`; the engine side is `commands/desktop-host-schedule-tool.ts`, `schedule/review-card.ts` and the relay's `scheduleReview` in `commands/acp-desktop-question.ts`, over the terminal's own `createScheduleToolHost`. The pictures in `e2e/scheduled-view.test.mjs` and `e2e/scheduled-tool.test.mjs` come from a home
that `e2e/scheduled-seed.ts` fills through the command line's own job builders.
