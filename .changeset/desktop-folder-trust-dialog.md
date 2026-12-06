---
'@namzu/desktop': patch
---

Choosing an existing folder asks "Trust this folder?" at once, before anything is started in it, and checks the folder for programs that would start by themselves while the dialog is open. Trust adds the project row immediately and the engine starts behind it, so "Use existing folder" no longer waits for a slow check or an engine start. Cancel stops the check and adds nothing.
