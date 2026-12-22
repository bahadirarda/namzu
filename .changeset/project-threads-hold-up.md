---
'@namzu/cli': minor
---

Fixes to project threads.

- Threads now read the project's goal, as the project chat does.
- Changing the model is refused while a thread works or waits to continue; before, it could close the engine under a working thread.
- Taking a folder away from a project pauses the working threads and ends the commands they left running. Each thread can be resumed.
- A thread or background agent whose turn came back failed, or stopped short of an answer (a usage, token or step limit), is now reported as failed or waits for the provider's limit. It was reported as finished, and threads waiting for it started.
- A thread's final answer reaches the project chat even when it sent a progress message first.
- A message or restart for a finished thread is refused while another thread is changing the same files in the same folder, in a Git folder too.
- Pausing a resumed thread a second time now stops its work, and Stop on a paused thread stops it for good.
- A thread's approval previews the file in the thread's own worktree.
- The terminal and the app no longer overwrite each other's saved threads. Git copies of threads are kept in `thread-copies.json` beside `threads.json`, where an older version does not remove them.
- Saved threads are found when the project chat works in a folder that was given to the project.
- The `namzu/project/threads/list` reply can carry `waitingOn` on a thread that waits for another one's files.
