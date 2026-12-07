---
type: Reference
title: Protected paths
description: isProtectedPath, ProtectedPathOptions and the protected name lists exported from @namzu/sdk, how a path is folded before it is compared, what is not resolved, and whether adding a list entry is a breaking change.
resource: packages/sdk/src/authorization/protected-paths.ts
tags: [sdk, permissions, files, security]
status: stable
generated: { by: process:claude-code, at: 2026-12-04T00:00:00Z }
---

# Protected paths

The kernel never lets a permission mode pre-approve a write to a protected path: git hooks, shell rc files, `.vscode/tasks.json`, credential homes, project settings and skill folders are files that run later, outside the turn. It asks with `isProtectedPath`, on the paths in a tool call's own arguments.

A host that runs a command in a separate isolated environment and copies the resulting file changes back never produces such a tool call. It asks the same question with the export:

```ts
import { isProtectedPath } from '@namzu/sdk'

const changed = ['src/a.ts', '.git/hooks/pre-commit']
const needsAPerson = changed.filter((path) => isProtectedPath(path))
```

**One working folder of the Namzu home is not asked about, for the file tools only.** A workflow script the model writes with the `edit`, `write` or `notebook_edit` tool under the current session's own `workflows/` folder (`<home>/projects/<slug>/<session>/workflows/...`, where `<home>` is the Namzu home itself, compared as a resolved path) is working material, not a setting, so the write follows the session's permission mode like any file in a working root. The executor passes the current session id to the check for those three tools only; a call with no session id gets no exemption. The project folder must be a project slug (letters, digits and hyphens) and the session folder a session id equal to the current one: another session's `workflows/` folder asks as before, and so does a shell line (`>`, `>>`, `tee`, `cp`, `mv`) that writes there. This is a call-time rule of the kernel's path escalation, not a change of `isProtectedPath`. The slug and session folders and everything below `workflows` must hold no protected name (a `SKILL.md`, a `.git`, a `.namzu` there still ask), a look-alike folder outside the home is not excused, a file with a second name (a hard link) is refused, and a link that leads out of the folder into a protected path is judged by where it leads. Settings, skills, hooks, credential stores, shell startup files and git hooks and config are always the person's question.

## What is exported

| Export | What it is |
| --- | --- |
| `isProtectedPath(path, options?)` | Whether a write to `path` is one of the protected kinds. Pure. |
| `isPersonOnlyProtectedPath(path, options?)` | Whether a protected write is one only a person may answer even in Auto (credential stores, shell and PowerShell startup files, Namzu's own settings and permission files, skills, git hooks, including a submodule's `.git/modules/<name>/hooks`); every other protected write may be settled by the judge. `options.roots` tells the legacy `<root>/skills` folder from a nested `src/skills`. Pure. Listed in [Permission modes](../cli/permission-modes.md#the-classifier). |
| `ProtectedPathOptions` | `{ remoteSession?: boolean }`. A remote session does not ask about the authored folders (`skills`, `agents`, `commands`) directly under the first `.namzu`. Default false. |
| `PROTECTED_DIRECTORIES` | Directory names; any segment matching protects the path. |
| `PROTECTED_NESTED_DIRECTORIES` | Adjacent segment sequences such as `.config/git`. |
| `PROTECTED_FILE_NAMES` | File names; the last segment matching protects the path. |
| `PROTECTED_ROOT_DIRECTORIES` | Names protected only as the first segment below a working root (`skills`). Pass the part of the path below the root. |
| `PROJECT_DIRECTORY_AUTHORED_FOLDERS` | The folders `remoteSession` excuses. |

## How a path is folded

Both the path and the list entries are folded the same way, per segment (split on `/` and `\`), before they are compared:

- case is ignored, including the dotless `ı` and the long `ſ`, which fold to `i` and `s`;
- a stream suffix after a colon (`.git:$INDEX_ALLOCATION`) is dropped;
- trailing dots and spaces, which Windows ignores, are removed;
- an 8.3 short alias (`GIT~1`, `BASHRC~1`) is read as the protected name it stands for.

The check reads only the spelling it is given. It never touches the file system, so a link is not resolved: a host that wants a link's target covered passes the target's path as well. In a remote environment the host has no way to resolve links on the guest, so a link there is not followed and a write through one is judged by its own spelling.

## Changing the lists

A host that snapshots the lists (to ship them to a guest, say) should expect them to grow. Adding an entry is a **minor** change: it makes the check stricter in the safe direction and nothing a caller wrote against the type stops compiling. Removing an entry is a **major** change, because a write that was asked about would silently stop being asked about. The exports are `readonly string[]`, so a snapshot is a copy, and a host that needs the kernel's answer should call `isProtectedPath` instead of re-implementing it from a copy.

## Held to the kernel

`packages/sdk/src/__tests__/protected-paths-agree.test.ts` runs a table of spellings through the export and through the kernel's own check of a declared write path (`runtime/query/path-escalation.ts`) and requires the same answer, for each spelling alone and below a root.
