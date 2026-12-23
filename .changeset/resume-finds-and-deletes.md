---
'@namzu/cli': minor
---

`/resume` now searches everything you and Namzu said in this folder's conversations, older ones included, and shows the line that matched; before, it only searched the title and the first and last message of the 50 most recent. `ctrl+x` twice deletes a conversation for good, with its saved file history.

Deleting is refused, with the reason, while the conversation is working or has a child that is, while one of its background jobs runs, while a scheduled task returns its results to it, or while another Namzu has it open.
