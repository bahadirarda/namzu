---
'@namzu/cli': minor
---

Waiting for a background command no longer sends the model back to look at it. The silent-command check-in (a message that woke an idle session and told the model to read the output and check the process, which models answered by polling) is gone, and so is the message about a command whose process looked gone: a command's exit wakes the session, and until then the person sees it counted in the status area. The model reads a running command's output file with `read` and stops a job with `stop_task` and its id, which now also stops background jobs and monitors. The exit notice names the output file instead of carrying the output. The running-work note lists a running command as `Background job <id> is still running (<command>). Do not start it again; to restart it, stop it with stop_task first.`, and the same line is carried across a compaction. `exec` and `-p` tell the model that a command still running at the end is waited for, and no longer point it at `wait_for_job`.

The line that closes a turn counts what still runs by kind, `1 shell, 1 monitor still running`, in place of `2 running in the background`.

Two commands that end within a moment of each other wake an idle session once, with both exits in the one message, instead of once per command. A job's exit notice labels its file `output file:` (it read `its output is in`), and the notices of several jobs stand as separate blocks rather than as bullets.
