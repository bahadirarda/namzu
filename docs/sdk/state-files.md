---
type: Reference
title: State file locks and recovery copies
description: The lock-file protocol for small files several processes change, and the recovery copies kept in the Namzu home before such a file is replaced or when it cannot be read.
resource: packages/sdk/src/utils/file-lock.ts
tags: [sdk, storage, locks, backups]
status: stable
generated: { by: process:agent, at: 2026-11-21T00:00:00Z }
---

# State file locks and recovery copies

A few small files in the Namzu home are changed by more than one process: the
terminal, the Desktop engine, `exec` and Desktop itself can run at the same time.
Each such change reads the file, edits it and writes it back, so two processes that
do it together would lose one change. The SDK gives one lock for that and one set of
recovery copies. The CLI uses both for its own state files; see
[Session storage](../cli/session-storage.md#state-files-several-processes-change).

## The lock

`withFileLockSync(lockPath, operation, { attempts?, wait? })` and its async form
`withFileLock` run `operation` while holding the lock file at `lockPath`.
`lockPathFor(file)` is `<file>.lock`, the name every writer of a file uses.

The protocol is the contract between writers, including ones that cannot load the
SDK (Desktop keeps a copy in `packages/desktop/src/main/engine-state-file.ts`):

- The lock is created exclusively (`'wx'`) with mode 0600. Its whole body is
  `<pid>:<epoch ms>:<24 hex digits>`. A creator whose body write fails (a full disk
  creates the file and then refuses its contents) removes the lock before it reports
  the error.
- A stale lock is reclaimed. A lock is stale when its recorded pid no longer exists;
  when it records no pid (empty or cut off) and its modification time is more than
  `EMPTY_LOCK_GRACE_MS` (10 s) away from now in either direction, because a creator
  writes the body right after creating the file; or when it records this process's
  own pid while this process does not hold it, which is a lock left by an earlier
  process that had the same pid (a container restart). Reclaimers are serialised by
  `<lock>.reclaim`, whose body is the reclaimer's pid, and the lock is checked again
  under that guard (same file, same body, same modification time), so a lock a live
  owner took in the meantime is never removed. A guard is cleared by the same rules.
  There is no age limit for a lock with a live owner: a slow owner keeps its lock.
- The locks a process holds are known to every copy of the SDK loaded in its main
  thread. The lock is not for worker threads: a worker's lock carries the process's
  pid and would read as left over to the main thread.
- A held lock is refused with a `FileLockError` (it carries `lockPath`), unless the
  caller passes `attempts` and a `wait` function, which runs between attempts.
- The owner removes the lock when it is done, and only while the lock still holds its
  own body.

`inspectFileLock(lockPath, now?)` says who holds a lock without taking or changing it,
as a `FileLockState`: `{ state: 'free' }`, `{ state: 'held', pid? }` (`pid` absent
while the creator is still writing the body), `{ state: 'stale', pid? }`, or
`{ state: 'unreadable', reason }`. A stale lock is taken over by the next change that
meets it; `namzu doctor` uses this to name one.

The account registry's locks follow the same protocol: `withAccountLock`,
`withAccountLockSync` and `withAccountRefreshLock` (see [Accounts](accounts.md)) now
run on it, and `AccountLockError` is a `FileLockError`, so a caller can catch either.

## Recovery copies

Copies live in `<home>/backups/` (`stateBackupsDir(home)`, mode 0700). Every copy is
written with mode 0600 whatever the source's mode, through a flushed temporary file
and a rename, and its mode is checked afterwards; a copy that stays readable by others
is removed.

| Name | Written by | Kept |
|---|---|---|
| `<file>.backup.<epoch ms>` | `backupStateFile(file, { home, now?, redact? })`, just before a write | At most one per `STATE_BACKUP_MIN_INTERVAL_MS` (60 s) per file; the newest `STATE_BACKUP_KEEP` (5). No copy is taken when it would equal the newest one, or when the file does not exist yet or holds only blank space. |
| `<file>.corrupted.<epoch ms>` | `preserveUnreadableStateFile(file, { home, now? })`, before a write over a file that could not be read is refused | One per distinct content (the same damage met again returns the existing copy, with `fresh: false`); the newest 5. The copy is read back and compared before the function returns. |

The number in a copy's name only grows for a file: a new copy is numbered at least
one past the newest of its kind, also after the clock went back, so the highest
number is always the copy written last, and pruning drops the oldest written. The
copy's modification time is set to the moment it was taken, and the one-a-minute
limit is measured from that time; a newest copy taken "later" than now does not hold
the next one off. `redact` is applied to the file's text before it is copied, for a
secret the coming write removes.

`backupStateFile` never throws: a copy that could not be taken does not stop the
write it was protecting, and it returns `undefined`. `preserveUnreadableStateFile`
throws when it cannot copy the file; the caller refuses its write either way.

`listStateFileCopies(home, file?)` lists the copies newest first, as
`StateFileCopy` (`path`, `file`, `kind: 'backup' | 'corrupted'`, `at` from the name,
`takenAt` from the modification time). `rewriteStateFileBackups(home, file, edit)`
changes every copy of one file: `edit` gets a copy's text and returns its new text or
`undefined` to remove it, a copy the edit throws on is removed, and a rewritten copy
keeps the time it was taken. The account registry uses both, under the store's lock
and before it writes, so that a removed API key is in no copy of `accounts.json`,
the one taken for that change included.

`writeFileAtomicSync(file, content, { mode? })` is the write both use: a temporary
file beside the target created with `mode` (default 0600), flushed with `fsync`,
renamed over the target, and the folder flushed where the platform allows it.

`temporaryPathFor(file)` is the scratch name any write-then-rename should use: `<file>.<pid>.<counter>.<random>.tmp`, in the same folder so the rename is atomic. Two writes of one file, in one process or two, never share it.

`renameResilient(from, to, options?)` and `renameResilientSync` (with `RENAME_BUDGET_MS`) are the rename every write-then-rename should end with. On Windows, replacing a file that another program holds open (an antivirus scan, the search indexer, a sync client, another Namzu process) fails with `EPERM`, `EACCES` or `EBUSY` until the holder lets go, which takes milliseconds to a few seconds. The helper asks again with a doubling, jittered pause (25 ms up to 400 ms) until a time budget is spent: `RENAME_BUDGET_MS.hot` (2 s) for a path something is waiting on, `RENAME_BUDGET_MS.save` (10 s, the default) for a save a person asked for. The synchronous form never blocks longer than `RENAME_SYNC_MAX_BUDGET_MS` (750 ms), whatever budget is asked, because it sleeps the whole thread; code that can wait longer uses the async form. When the budget is spent it rethrows the original error: copying over the target is off by default (`copyFallback: true` opts in) because a copy can tear, which a lease, a credential or a checkpoint must never do. With `cleanup: true` it removes the temporary file when it gives up, and it rethrows the original error. Any other error is thrown at once.

The session lease uses the hot budget. A lease renewal the machine refuses never ends a turn: the recorder keeps the lease it holds, logs a warning and asks again on the next heartbeat or write. The `lease.json` view is a courtesy copy and a failed write of it is skipped. Only a renewal that finds another process holding the session stops the turn, with the message that another process took the session over.

Nothing is restored on its own. Restoring is copying a `.backup.` file back over the
file it copies, while no Namzu process is changing it.
