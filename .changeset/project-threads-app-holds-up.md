---
'@namzu/desktop': patch
---

- A thread resumed after you narrowed the permission mode runs under the new mode, not the old one.
- A thread you just messaged or resumed counts as running work, so quitting asks first.
- After Stop, Stop on a retried reply, or Stop and archive, a thread that ends no longer starts a reply.
- Removing a folder stops the running replies and background commands of the whole project, wherever they started. An engine that cannot take the folder away while it runs is restarted.
- Opening a waiting thread shows that thread's own request.
- A thread can be stopped from its own panel.
- Project settings no longer asks for an engine restart after a folder change the engine already took.
- Threads queued behind a paused thread's files no longer keep the computer awake or hold back updates.
- A folder's own instructions file is no longer shown as its goal, and every project edits its instructions in the Context tab. An empty folder offers starters that fit it.
- Editing instructions longer than the limit no longer cuts off the end of the file. Saving waits until the text fits.
- A thread resumed, or a report started, right after you change the permission mode waits for the engine to take the new mode.
