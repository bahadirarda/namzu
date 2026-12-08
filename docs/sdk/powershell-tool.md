---
type: Reference
title: The PowerShell tool
description: The powershell tool, where it is offered, how its command is run, what a permission rule can read of it and what is always refused.
resource: packages/sdk/src/tools/builtins/powershell.ts
tags: [sdk, tools, powershell, windows, permissions]
status: stable
generated: { by: process:claude-code, at: 2026-12-08T00:00:00Z }
---

# The PowerShell tool

`powershell` runs one PowerShell command line on the host, next to `bash`. On Windows `bash` runs `cmd` unless Git Bash is found, so this is the tool for cmdlets, pipelines and `.ps1` work.

## Where it is offered

- Windows: on when a PowerShell is found (PowerShell 7 `pwsh` first, then Windows PowerShell 5.1).
- macOS and Linux: off unless `NAMZU_POWERSHELL_TOOL=1` or the setting `tools.powershell` is `on` and a `pwsh` exists.
- `NAMZU_POWERSHELL_TOOL=0` or `tools.powershell: off` removes it everywhere. `NAMZU_POWERSHELL` names the executable to use.
- A turn that runs in a sandbox never gets it: the sandbox shell is the sandbox's own.

## How a command runs

The command is sent as `-EncodedCommand` with `-NoLogo -NoProfile -NonInteractive -OutputFormat Text`. A wrapper records the exit code and, for a foreground call, the working folder, which the next call starts in. Input is `command`, `timeout`, `description` and `run_in_background`; a background call is a job like a `bash` one. Output is decoded as UTF-8 and capped as for `bash`.

## Permissions

`commandDialect` stays `cmd`, so the shell reader treats the line as opaque; `commandLanguage: 'powershell'` routes it to a PowerShell reader instead.

- Read-only: a line is read-only only when it is written out literally (words, `-Parameter`, plain quotes, `;`, `|`) and every command is a known read-only cmdlet or program (`Get-ChildItem`, `Get-Content`, `Select-String`, `git status` and similar). Variables, sub-expressions, script blocks, call operators, redirections to files and abbreviated parameters make it a question. So do `--`, a pipe that starts a line, a pipeline that hands a property (`-ExpandProperty`) to a path reader, waits that add up past ten seconds, and (on Windows PowerShell 5.1) a program after a folder change.
- Person-only CLI commands: a line that builds the CLI's verb or program out of variables, `+`, `-f` or a wildcard is a question for a person, as a line that spells the command out is refused.
- Always refused: recursive removal of a drive, system folder, home folder or the working folder; disk and boot commands; `Set-ExecutionPolicy`; switching off Defender; deleting shadow copies; shutting the machine down.
- A path outside the allowed folders is asked about, as for `bash`.
- A session allow never covers a PowerShell line: the question offers this call only.
- Auto review sees the line tagged `[powershell <edition>]`.

## Rows

The terminal and Desktop draw the call like a `bash` row, with a PowerShell label and PowerShell colours.
