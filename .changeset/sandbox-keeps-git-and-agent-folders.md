---
'@namzu/sdk': major
'@namzu/cli': major
'@namzu/desktop': patch
---

A program in the local sandbox can no longer write `.git`, `.agents`, `.namzu` or `.aws`. This applies to the macOS sandbox and to Linux with `bwrap`, at the top of the working folder and of every added folder, and to the git folder a `.git` file points to. Every other write in those folders works as before, and reading is unchanged. Nothing changes with the sandbox off (the CLI's default), on Windows, or on a Linux machine without `bwrap`, where the sandbox does not confine files.

What stops working with the sandbox on:

- A sandboxed command that changes the repository, such as `git add`, `git commit`, `git checkout <branch>`, `git stash` or `git config`, now fails. The model is told why and can ask to run that one command outside the sandbox, which you approve each time. Where nobody can be asked (`namzu exec` without approval, a scheduled run) it stays refused.
- A tool or install script that writes these folders (a hook installer, a skill script that writes beside itself) fails the same way. A completion gate that does so fails.
- On macOS such a folder also cannot be created where none exists, so `git init` at the top of a project needs the same approval. On Linux a folder that does not exist yet can still be created.

A linked worktree given with `linkedWorktreesOf` (a conversation's own worktree) still commits inside the sandbox; its hooks and configuration stay read-only.

To keep one of these folders writable, name it as an added folder by its full path: `additionalDirectories` in the CLI's configuration, or `SandboxCreateConfig.additionalDirectories` in the SDK.
