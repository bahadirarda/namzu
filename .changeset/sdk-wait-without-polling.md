---
'@namzu/sdk': major
---

A background job is now waited for by ending the turn, and the model is no longer offered a tool that reads a running job. Breaking, three changes a caller can see:

- `query()` and the agents built on it withhold `job` and `wait_for_job` from the model's tool list whenever the turn saves a job's output to a file (it has a scratch folder: a session on disk, or `scratchpadDirectory`) and offers a `stop_task` tool. The model reads that file with `read`. To keep the old list, pass the new `exposeJobTools: true`, or do not offer `stop_task`; a sandboxed turn or one with no scratch folder is unchanged. `JobTool` and `WaitForJobTool` are still exported, marked `@deprecated`.
- The text the model reads changed. `bash` with `run_in_background` now answers `Command running in background with ID: <id>. Output is being written to: <file>. ...` instead of `Started background job <id>; state: running...`; a caller that matches the old sentence must match the new one. A job's exit notice is now a `system-event` block (id, status, one summary line, the output file) and no longer copies up to 2048 bytes of the job's output; read the file instead. `formatJobExitNotice`'s second argument is ignored and `JOB_NOTICE_INLINE_OUTPUT_MAX_BYTES` is `@deprecated` and unused.
- `SystemEvent` gains the optional `omitBody`, and the monitor start text names `stop_task` first.

`query()` also keeps `job` and `wait_for_job` when `stop_task` is denied or left out of `allowedTools`, since the model would otherwise have no way to stop a job.

A job's exit notice names the job by its description when it has one and only otherwise quotes the command, cut at 120 characters (`JOB_NOTICE_COMMAND_MAX_CHARS` was 300); a caller that matched `Background job <id> (<command>)` in a described job's notice must match `<description> (background job <id>)`.

The result of starting a background command ends its advice with an example, "such as a server's ready line or port", and says "the user" where it said "the person". A job's exit notice names its file on a `more: output file: <path>` line (it read `more: its output is in <path>`); a caller that matched the old words should match the new ones.
