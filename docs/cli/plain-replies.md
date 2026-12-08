---
type: Reference
title: Plain replies
description: What the model is told about who reads its messages, how Desktop titles a step, and which tool results say they are for the model alone.
resource: packages/cli/src/context/system-prompt.ts
tags: [cli, desktop, prompt, replies]
status: stable
generated: { by: process:claude-code, at: 2026-12-08T00:00:00Z }
---

# Plain replies

A person reads two things: the model's messages, and a separate list of the steps it took. A message that repeats the list in the model's own words (tool names, flags, job ids, scratch folders, exit codes) tells them nothing the list does not, and a person who is not a developer cannot use it.

## What the model is told

Every session turn carries one paragraph after the working rules (`PLAIN_REPLY_GUIDANCE` in `packages/cli/src/context/system-prompt.ts`):

- the person sees the model's messages and, apart from them, the steps it takes, so a message need not repeat the steps;
- say what was found or made in plain words about the person's goal;
- do not name tools, ids, flags, error codes, background jobs, internal folders or variables (scratch, session, `$NAMZU_` names), and name a file only where the person has to open or find it;
- a progress note is one short sentence, written only when it helps;
- report results, not mechanics;
- when the person asks for a command, or has to run one, give it in a code block.

Desktop (a host named `<product> Desktop`) adds one line: the person may not be a developer, so leave out code, the model's own working files and technical terms unless asked, and explain a needed one in a few words. The terminal does not get that line.

Three other texts changed with it:

- The working rules' "Keeping the user informed" section asks for progress lines that name the goal, not the tool, and lists command lines and job ids with the things to leave out.
- The quiet-stretch nudge ([Notes the model reads as a turn goes](turn-notes.md)) asks for one plain sentence about what the person wants, with no tool, command or file named.
- The stable environment block (shell, sandbox, scratch and Windows facts) opens with "These facts are for you. Do not retell them to the person unless they ask or they need one to act."

A `--system-prompt` override replaces all of it, as it replaces the rest of the prompt.

## Results that are for the model

A tool result keeps its facts and, where the model would otherwise pass them on, ends with "This note is for you": the background-job messages of `bash` (started, moved to the background, handed over), the shell folder notices, and the edit refusal for a file that was not read, which no longer names the `read` tool.

## Step titles in Desktop

A step row is titled with what the model said the step is for. When it gave nothing, the title is a plain verb, never the tool's id and never the raw command:

| Call | Title |
|---|---|
| a command with no description | Running a command, Ran a command |
| a tool with a known id (`stop_task`, `present_file`, `wait_for_job` and the like) | Stopped a background task, Showed a file, Waited for a background task |
| any other id, an extension's included | Using a tool, Used a tool |
| a declined call of one of these | Declined showing a file, or Declined that action |
| a tool the engine does not have | Namzu couldn't use that tool |

A command that waits for an answer keeps the command in its title, because that is what is being decided. The command is in the opened step (`$ command`, the output and the exit code) and in the row's tooltip.

Proof: `replies-are-written-for-the-person.test.ts`, `quiet-stretch.test.ts`, `environment.test.ts`, `the-doctrine-fits-its-reader.test.ts`, `bash-model-text-for-you.test.ts`, `tool-transcript-presentation.test.ts`.
