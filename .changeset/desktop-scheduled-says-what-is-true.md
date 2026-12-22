---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The Scheduled screen now says what is true about a task.

- A held task says its saved definition was changed outside Namzu, also after the scheduler has set it back to waiting.
- A pause made from a conversation reads "Paused by Namzu", not "by you"; a task made with the form is no longer "created in a conversation"; history lines are sentences instead of codes.
- Names keep letters such as the Turkish dotless i.
- Run notices follow each task's "Tell me when" switches, one switched-off kind no longer hides the others, the sidebar mark shows a failed last run, and a run notice that cannot open its conversation says why.
- Cancelling the confirmation that follows the form removes the task again. Delete and Run now messages no longer name places that do not exist.
- When turning background runs on fails, Settings shows why and offers Repair.

For hosts: `namzu/schedule/jobs` and `namzu/schedule/job` answer with each task's `notify` switches and, for one task, `made` (`form`, `conversation` or `terminal`); history reasons no longer carry terminal commands. Both fields are additions an older application ignores.
