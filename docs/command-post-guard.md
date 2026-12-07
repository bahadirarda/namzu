---
type: concept
title: Posts that tell you to run a command
description: What the repository does automatically with an issue, comment or review comment that asks readers to run a command that downloads and runs code, and what maintainers will never ask of you.
resource: .github/workflows/guard-malicious-commands.yml
tags: [security, operations, github]
generated: { by: human:bahadirarda, at: 2026-12-07T00:00:00Z }
---

# Posts that tell you to run a command

Maintainers will never ask you to paste a command from an issue, a comment or a review comment into a terminal, PowerShell, the Run box (Win+R) or the Win+X menu. Install and update steps live in the documentation and in the installer, not in a comment thread. If a post tells you to run a line that fetches something from a host and runs it, treat it as an attack, do not run it, and report the account.

## What is removed automatically

`.github/workflows/guard-malicious-commands.yml` reads each new or edited issue, issue comment and pull request review comment. The detector, `.github/scripts/malicious-command-check.mjs`, flags text that fetches and runs code or decodes and runs it, including forms built to hide it:

- PowerShell `iex` or `Invoke-Expression` next to `irm`, `iwr`, `Invoke-RestMethod`, `Invoke-WebRequest`, `Net.WebClient` or `DownloadString`, also through a string-format host (`"{0}…" -f`), concatenation (`'i'+'ex'`), backticks or zero-width characters, `[scriptblock]::Create`, and a download followed by `Start-Process`;
- `-EncodedCommand` or `-enc` with a base64 payload, `FromBase64String` fed to an executor, `base64 -d | sh`;
- `curl` or `wget` piped to `sh`, `bash`, `zsh`, `python`, `node` or `iex`, `bash <(curl …)`, `eval "$(curl …)"`;
- `mshta`, `certutil -urlcache`, `bitsadmin /transfer`, `rundll32 … javascript:`, `regsvr32 /i:http…`, `msiexec /i http…`;
- a "press Win+R, paste" instruction beside such a command.

A command that only fetches (`curl https://api…`, `npm install`, a listing, a stack trace) is not flagged.

Only authors GitHub labels `NONE`, `FIRST_TIMER` or `FIRST_TIME_CONTRIBUTOR` are scanned, and a `CONTRIBUTOR` only for an edit that adds such a line. Owners, members and collaborators are never touched, so the documentation and tests can quote install commands.

On a hit:

- a comment or review comment is deleted;
- an issue's body is replaced with a one-line notice, and the issue is closed as not planned and locked;
- one short reply is posted on the thread, and the label `security: removed-command` is added.

The workflow runs from the default branch with `contents: read`, `issues: write` and `pull-requests: write`, checks out only the detector, and never puts the post's text on a command line. It is not part of `ci.yml` or `release.yml` and gates nothing. The tests are `scripts/__tests__/malicious-command-check.test.mjs`.
