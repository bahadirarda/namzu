---
'@namzu/sdk': patch
---

Stopping a background job now answers when a program no signal reaches still holds the job's output: one that started a session of its own, cleared its environment and outlived its parent. Before, `kill()` stayed pending for as long as that program lived, and so did what waited on it, such as running a development server anew. The job is now recorded as stopped once the grace a stop allows is over; the program is left as it is.
