---
'@namzu/sdk': major
'@namzu/cli': patch
'@namzu/desktop': patch
---

What a reply calls after it asks you a question no longer runs. Before, an edit or a command the model had planned in the same reply ran as soon as you answered, whatever you said.

**Changed default.** When a reply calls `ask_user_question`, every call after it in that reply is answered with a skipped result (`tool_completed` with `skipped: true`, not an error) that says to decide again with the answer. No `pre_tool_use` hook runs for a skipped call and nobody is asked to approve it, so it is also absent from the review request. Calls before the question run as before, and the same holds for a batch resumed after a restart. A question whose own input is refused holds nothing back. A held call does not count as work done for the completion check, and the terminal draws a skipped call as one that did not run, outside its counted groups. There is no setting for the old order: the model makes the call again when it still wants it.
