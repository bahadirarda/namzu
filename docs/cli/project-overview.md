---
type: Guide
title: Project Overview and threads
description: The experimental coordinator for a project (the coordinator.enabled setting, shown in Settings under Experimental as "Project overview and threads"): an Overview conversation that starts threads, the five thread tools and when each refuses, the rules the Overview is told, how a thread is a teammate with the project's id, the Desktop row and the terminal's /overview, and what phase 1 leaves out.
resource: packages/cli/src/integrations/threads/
tags: [cli, desktop, teams, projects, experimental, settings]
status: draft
generated: { by: "claude-sonnet-5", at: "2026-12-07" }
---

# Project Overview and threads

A project can have an **Overview**: one long-lived conversation that coordinates the project. You hand it one thing or a list; it answers quick questions itself and starts a **thread** for each independent piece of work, runs them side by side, and tells you as each one finishes, fails or needs you. A thread is an ordinary conversation attached to the project. This page covers phase 1: the setting, the Overview, the thread tools and their refusals, the prompt, and the two places it shows (the Desktop row and the terminal's `/overview`). The Threads tab, the Context tab and the cards are later phases.

## Turning it on

Experimental, off by default. The setting is `coordinator.enabled` (Settings, Experimental, **Project overview and threads**; or `namzu config set coordinator.enabled true`). It is your own config file's and the managed file's: a repository's `.namzu/config.yaml` cannot turn it on, because a project must not start helpers that spend your limit. The setting is read again at every tool call and every turn, so turning it off stops the thread tools at the next call and takes the Overview prompt out of the next request; threads already running keep running until they end.

With it off nothing of this shows: no row in Desktop, no `/overview` in the terminal's menu, no thread tools and no Overview prompt.

## The Overview

- **Desktop.** With the setting on, each project's list starts with a pinned **Overview** row (it shows no age; it lives as long as the project). The first click makes the project's one Overview conversation and opens it; later clicks, and a restart, find the same one. The conversation is named *Overview*, is kept out of the ordinary conversation list while the setting is on, and never changes its name from the first message. Moving it to another project drops the mark. With the setting off it is an ordinary conversation again.
- **Terminal.** `/overview` (listed only while the setting is on) turns the current conversation into the Overview of the folder it runs in; the folder's path gives the project id, so a thread carries the same id in every conversation of that folder. `/overview threads` lists the threads with their state, `/overview stop <name>` stops one. The words are keywords, never flags. The thread tools are mounted at the start of a terminal conversation while the setting is on; if you turn it on later, start a new conversation.

The Overview works with the same tools as any conversation and may do work itself when it is small. It is told what it is and how to coordinate in a short block added to every request (request-only context, never a message in the history).

## What the Overview is told

Seven one-sentence rules (`OVERVIEW_RULES` in `src/integrations/threads/prompt.ts`), each with a test of its own:

1. One thread for each independent piece of work, run side by side; small questions, summaries and lookups are answered in the Overview, and it does work itself only when it is small.
2. Never two threads on the same files at once; each thread is told which files or folders are its own, and a second one on the same files starts after the first has finished.
3. Report without being asked: one line when a thread finishes, fails or needs you; nothing when there is nothing to say.
4. Ask only for a real fork; settle the rest with a default and say which.
5. Threads work under the same permissions as the Overview, which cannot widen them; nothing is merged, pushed, sent, published or deleted unless you asked.
6. A question about what to do, or a loose list, changes nothing yet: it proposes two to four threads and starts the first when you say go.
7. Its own instructions, repositories and schedules change only after asking.

The first two are held by the model's plan in phase 1; enforcing them in code (declared paths, a worktree for each thread) is phase 3.

## The thread tools

| Tool | What it does |
| --- | --- |
| `start_thread` | `title`, `prompt` and an optional `model`: starts a thread that runs in the background and returns at once. The thread is told the project's name and goal and then the brief. |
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

## Left out in this phase

- Threads are not resumable after the program restarts, as teammates are not; the list of threads is that of the running conversation.
- The Threads tab, the Context tab, cards for starting and finishing threads and the thread rows in the sidebar (phase 2).
- Declared paths with a worktree for each thread, waiting for a usage limit and continuing when it resets, pausing the coordinator with the project (phase 3).
- A coordinator model and effort of its own, scheduling from the Overview, the first-turn suggestions (phase 4).
