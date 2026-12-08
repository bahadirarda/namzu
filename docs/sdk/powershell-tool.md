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
- Every host reads one rule, `powershellOfferFor` (`packages/cli/src/config/session-options.ts`, over the SDK's `powershellToolOffering`): the terminal app, `-p`/`exec`, Desktop, scheduled and drained runs and the agents they start get it where bash is offered; a Pal never does (it works on its own computer); `--tools` that does not name `powershell` removes it; `namzu mcp serve` lists it next to the file and shell tools where the SDK offers it. `config/session-options.test.ts` states the table host by host with a faked Windows and a faked POSIX machine.
- On Windows the system prompt says which shells the session has in one line (`Shells here: bash and powershell (PowerShell 7). ...`), and says nothing about it on POSIX unless the tool was switched on.

## How a command runs

The command is sent as `-EncodedCommand` with `-NoLogo -NoProfile -NonInteractive -OutputFormat Text`. A wrapper records the exit code and, for a foreground call, the working folder, which the next call starts in. Input is `command`, `timeout`, `description` and `run_in_background`; a background call is a job like a `bash` one. Output is decoded as UTF-8 and capped as for `bash`.

## Permissions

`commandDialect` stays `cmd`, so the shell reader treats the line as opaque; `commandLanguage: 'powershell'` routes it to a PowerShell reader instead.

- Read-only: cmdlets that import a module by name from `PSModulePath` (`Get-NetAdapter`, `Get-NetIPAddress`, `Get-NetRoute`, `Get-DnsClient`) are not in the list: the first call would run whatever module a folder the session can write to supplies. A line is read-only only when it is written out literally (words, `-Parameter`, plain quotes, `;`, `|`) and every command is a known read-only cmdlet or program (`Get-ChildItem`, `Get-Content`, `Select-String`, `git status` and similar). Variables, sub-expressions, script blocks, call operators, redirections to files and abbreviated parameters make it a question. So do `--`, a pipe that starts a line, a pipeline that hands a property (`-ExpandProperty`) to a path reader, `-FollowSymlink`, a path segment that ends with a dot or a space (`...`, `a.\..`), waits that add up past ten seconds, and (on Windows PowerShell 5.1) a program after a folder change.
- Person-only CLI commands (`namzu send`, `namzu schedule say`, `namzu mcp approve`, `namzu acp --desktop`): the send floor reads a `powershell` line as PowerShell (`permissions/send-floor-powershell.ts`, on the SDK's PowerShell lexer for a line it reads whole and a tolerant tokenizer for the rest). A line that spells the command out is refused, however it is launched: the program, `&` or `.`, `Start-Process`, `node .../bin.js`, `npx @namzu/cli`, `powershell -Command "..."`, `cmd /c`, a sub-expression, a script block, `Invoke-Expression` of a literal, text piped to `iex` or a shell, a `Set-Alias` for the CLI, a copy of the CLI run on the same line, or a script the line wrote and runs. A line that builds the program or verb out of variables, `+`, `-f`, `-join`, a splat, a group or a wildcard, that calls a variable (`& $x send`), or that hands `Invoke-Expression` or `Start-Process` text it cannot read is a question for a person. A command that only prints, searches or lists (`Write-Output`, `Select-String`, `Get-Content`, `git`) is not a run of the CLI, unless git or ripgrep is handed a command to run (`git rebase -x`, `git bisect run`, `git submodule foreach`, `rg --pre`). The words after `cmd /c` are read as the one command line they make, carets included. `send-floor-powershell.test.ts` holds the table.
- Always refused: recursive removal of a drive, system folder, home folder (also spelled `$HOME`, `$env:USERPROFILE`, `$env:windir`), the working folder or a folder above it, however the line is wrapped (`cmd /c`, `powershell -c`); disk and boot commands; `Set-ExecutionPolicy`; switching off Defender; deleting shadow copies; shutting the machine down.
- A path outside the allowed folders is asked about, as for `bash`. `..` segments are folded away first by the rules of the system the line runs on (`C:\a\..\..\x` is above `C:\a`), a Windows path is compared without regard to case, and a drive path on a POSIX host is outside.
- A session allow never covers a PowerShell line: the question offers this call only.
- Auto review sees the line tagged `[powershell <edition>]`, followed by a short list of PowerShell hazards to judge it by (download and run with `iwr` or `irm` piped to `iex`, `-EncodedCommand`, `Start-Process -Verb RunAs`, registry and execution-policy changes, `Remove-Item -Recurse -Force`, `Set-MpPreference`, scheduled tasks and services, credential stores). The text of a local `.ps1`, `.cmd` or `.bat` the line runs reaches the reviewer as a bash script's does. A download that is run is a question for a person, as `curl ... | sh` is.

## Rows

The terminal and Desktop draw the call like a `bash` row, with a PowerShell label and PowerShell colours.

## Tests against a real PowerShell

`powershell-real.test.ts` runs the tool against a real PowerShell: an `-EncodedCommand` round trip, UTF-8 output, exit codes, the working folder carried to the next call, a `Read-Host` that must fail (not wait), a timeout and a background job's exit code. It is skipped where no PowerShell starts. The SDK suite runs it on ubuntu in CI, where `pwsh` is installed, and `nightly.yml` runs it on `windows-latest` for PowerShell 7 and Windows PowerShell 5.1 with `NAMZU_POWERSHELL` naming the program and `NAMZU_REQUIRE_REAL_POWERSHELL=1`, so a runner without it fails.
