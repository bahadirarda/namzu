---
'@namzu/cli': minor
---

Fixes to project threads.

- Threads now read the project's goal, as the project conversation does.
- Changing the model is refused while a thread works or waits to continue; before, it could close the engine under a working thread.
- Taking a folder away from a project pauses the working threads and ends the commands they left running. Each thread can be resumed.
- A thread or background agent whose turn came back failed, or stopped short of an answer (a usage, token or step limit), is now reported as failed or waits for the provider's limit. It was reported as finished, and threads waiting for it started.
- A thread's final answer reaches the project conversation even when it sent a progress message first.
- A message or restart for a finished thread is refused while another thread is changing the same files in the same folder, in a Git folder too.
- Pausing a resumed thread a second time now stops its work, and Stop on a paused thread stops it for good.
- A thread's approval previews the file in the thread's own worktree.
- The terminal and the app no longer overwrite each other's saved threads, and each works only on the threads of its own project. Saved threads are also kept in `thread-records.json` beside `threads.json`, so an older version running in the same folder cannot remove them.
- Saved threads are found when the project conversation works in a folder that was given to the project.
- The `namzu/project/threads/list` reply can carry `waitingOn` on a thread that waits for another one's files.
- A paused, waiting or failed thread is no longer started again by a teammate's message or task. The message waits until the thread carries on.
- Restarting a failed or stopped thread is refused while another thread is changing the same files.
- `namzu/project/folders` answers once a removed folder is out of reach (threads paused, background commands ended), with `whole: true`.
