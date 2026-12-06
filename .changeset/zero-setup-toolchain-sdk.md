---
'@namzu/sdk': minor
---

New `provisionTool(pin, options)`, `ensureGit(options)`, `readProvisionStatus(name)`, `MINGIT_PINS` and `ToolchainUnavailableError`: fetch a pinned program into `<NAMZU_HOME>/toolchain/<name>/<version>` with a SHA-256 check, resume, a swap-in unpack and a lock shared across processes. On Windows, `GitWorktreeDriver` now fetches the pinned MinGit the first time it needs git and the PC has none (it puts it on the process's PATH only). Nothing changes where git is already on PATH, and nothing is fetched on macOS or Linux.
