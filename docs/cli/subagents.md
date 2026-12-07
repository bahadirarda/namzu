---
type: Concept
title: Subagents and teammates
description: What a subagent and a teammate are, how they differ, and where each is described, with what an unattended run can do with them.
resource: packages/cli/src/integrations/subagents/runtime.ts
tags: [cli, agents, subagents, teams]
generated: { by: "claude-sonnet-5", at: "2026-12-02" }
---

# Subagents and teammates

Both are helpers the `Agent` tool starts: a separate session with its own context and tools, working while the one that started it carries on or waits.

| | Subagent | Teammate |
| --- | --- | --- |
| Started by | an `Agent` call | an `Agent` call that gives a `name`, with teammates on |
| Lives | until its one piece of work ends (it can be resumed by `send_message`) | on a team, idle between pieces of work, woken by mail or a task |
| Talks to | its parent, through its result | the lead and the other teammates, with `send_message`, and a shared task list |
| Own checkout | `workspace: "worktree"` | `workspace: "worktree"`; then one piece of work, and it leaves the team |
| Model | the call's `model`, `provider` and `effort`, else the parent's | the same |
| Limits | `token_budget` and `timeout_ms` on the call, never more than the parent has left | the same |
| Off by default | no | yes: `teams.enabled`, `NAMZU_TEAMS=1` or `--teams` |

In a run with nobody at it (`exec`, print mode, a scheduled job) a lead can open as many helpers as there is work: each in its own worktree, on its own model, under its own limits, saving before the run's time runs out. The rules that bind them are the run's permission set and, in a scheduled job, the scheduled-run floor.

## Which type to pick

The built-in types differ in what they may touch, not in how they run.

| Type | Tools | Use it for |
| --- | --- | --- |
| `general-purpose` (default) | everything the parent has | any task that creates or changes files, installs, builds, commits, starts programs or runs tests |
| `explore` | search, read, the web tools, and the shell for calls that only read | looking something up: where a symbol lives, which version of a tool is installed |
| `plan` | the same as `explore` | a step plan before a change |
| `fork` | the parent's tools | a side task that continues this conversation |

`explore` and `plan` keep the shell, but each call must pass the same read-only check the permission system uses (`ls`, `cat`, `git status`, `git log`, `git diff`, a `--version` check). A call that does not (a write, an install, a background job, a command that leaves the sandbox) is refused before any review with a plain error that names `general-purpose`; the person is never asked. They never hold `write`, `edit`, notebook edits or the `Agent` tool. A brief for either that mentions a change (install, build, commit, fix) gets a note in the launch result telling the parent to relaunch as `general-purpose` if the task needs one; the launch is not blocked. A file agent with `readOnly: true` gets the same roster. MCP tools stay subject to the trusted-source rule. A tool the server called read-only is not enough on its own.

The SDK exports `readOnlyDelegateToolset`, `readOnlyCallsOnly` and `readOnlyCallRefusal` for hosts that build the same roster.

Where to read more:

- [Delegated work](delegated-work.md): launching, queueing corrections, completion, worktrees, agent files and saved agents.
- [Teammates](teams.md): teams, mail, the task list, a teammate in its own worktree, and teammates with nobody at the run.
- [Scheduled tasks](scheduled-tasks.md#helpers-on-other-providers): which providers a job's helpers may use, and the save grace.
- [Managed Git worktrees](worktrees.md): listing and removing what remains.
