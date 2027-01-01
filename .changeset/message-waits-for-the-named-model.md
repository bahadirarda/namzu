---
'@namzu/desktop': patch
---

A message you send while `/model <name>` is still being looked up now waits for the answer and goes to that model, also when you have already removed the `/model` line from the box. Before, it went to the model you had before. The Send button shows that it is waiting, and Escape or Stop takes it back. It does not go by itself if no model has the name, or if you change the words, the files, the model or the permission mode meanwhile: the words stay in the box. A `!` command and a message added to a running reply are not held.
