---
"@namzu/sdk": minor
---

A finished task's notice and a finished background job's notice now carry a `title:` line with the description the person sees, and the notice tells the model to name each job by that title, never by order or id. New optional second argument to `formatCompletionNotification` (`{ titleOf }`) and optional `title` argument to `CompletionInbox.launched`, plus `CompletionInbox.titleOf`; callers that pass neither see the old text plus the naming sentence. The `create_task` background launch result names the title, and the delegation doctrine gains one line about naming launched work by its title.
