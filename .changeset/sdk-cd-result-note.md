---
'@namzu/sdk': patch
---

A shell command that runs its own `cd` to another folder now gets a short note at the end of its result saying to pass `workdir` or an absolute path next time. Nothing asks or is refused because of it, and a line without a `cd` is unchanged. The environment text in the system prompt says another folder is reached by absolute path, not `cd`. Nothing a caller does has to change.
