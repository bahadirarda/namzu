---
'@namzu/cli': minor
---

`/resume` now searches everything you and Namzu said in this folder's conversations, older ones included, and shows the line that matched; before, it only searched the title and the first and last message of the 50 most recent. `ctrl+x` twice deletes a conversation for good, with its saved file history.

Deleting is refused, with the reason, while the conversation or one of its agents or threads is being written, while a `!` command or one of its background commands runs (here or in another Namzu), while a scheduled task returns its results to it, or while another Namzu has it open. A conversation whose reply was cut off, or that has a paused turn or thread, can be deleted: its threads and agents lose their conversations with it. Messages taken back in Desktop are not found by the search.
