---
"@namzu/sdk": major
---

Three fixes for a command that moves to the background while it runs (at its time limit, on the person's request, or so that their message can go first).

- Changed default: `BackgroundJobRegistry`'s `maxJobsPerOwner` (8) no longer applies to such a move, only to starting a job. With the list full, the command was stopped instead, as timed out at its limit. The moved command is counted, so starting another job is refused until the count is under the number again. The refusal then says how many are running. A host that wants the old behaviour can throw from the `adopt` it hands to the tools when its own count of running jobs has reached the number.
- The job's start time is the command's own start, not the moment it moved, so elapsed times and the exit notice count the whole run.
- `wait_for_job` with `output_stream` now finds lines of a moved `bash` command. Its stderr had been joined to stdout, so asking for `stderr` matched nothing; either name now searches the one stream. The result then carries `mergedStreams: true`, and the tool says the two streams are one instead of naming one.
