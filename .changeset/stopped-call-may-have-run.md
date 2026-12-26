---
'@namzu/sdk': patch
'@namzu/cli': patch
---

A tool call that is stopped or times out after it had started now tells the model that it may have taken effect in part or in full and that it should check before repeating it. Until now the model read only "was cancelled". Calls that only read get no warning, and a call that never started says it did not run.

The answer also keeps what the call had printed until then (command output, the lines a `run_code` program printed), after the same result guardrails as a finished call. A command that a "send now" message moved to the background is reported as still running under its job id instead of as cancelled. A sub-agent stopped or out of time after it had used tools, or stopped from outside before it reported back, carries the same warning. So do a shell command killed by its own time limit and a connector request that outlived its deadline, unless the call only reads.

A stop now waits up to five seconds for a result guardrail to screen the printed output, and drops the output if it has not answered by then.

A `run_code` program now reads both ends of a long error from a call it made, not only its first 4096 characters.
