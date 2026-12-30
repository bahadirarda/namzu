---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

A message you send while the app's browser runs several steps in one go now stops the steps that are left: the running step finishes, the message is read, and the work goes on from there. For package users: `ToolContext` and the query parameters have a new optional `operatorWaiting`, a look at whether a message is waiting that takes nothing from the queue. Where a host passes it, a `browser_act` `steps` call ends early, successfully, and the other browser acts of the same model response are not run.
