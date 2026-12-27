---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

Namzu is now told to close what it opened only for its own work, such as an app, a window, a tab, a server or a simulator, when that work ends, also when it failed. After a stop it is told to do so in its next reply, unless it goes on with that work. What was already open, what you asked it to open or start, what you are using or should see and anything with unsaved changes that are not its own stay, and it says what it could not close. When a port is in use, it is now told to stop the program holding it only if it started that program, and otherwise to use another port.

This is an instruction to the model, not a step the program carries out, so it is not a guarantee. It is part of the working rules of `@namzu/sdk` (`CODING_AGENT_WORKING_SECTIONS.finishing`) and reaches sub-agents too.
