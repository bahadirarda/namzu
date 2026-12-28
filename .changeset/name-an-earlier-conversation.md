---
'@namzu/desktop': patch
'@namzu/cli': minor
'@namzu/sdk': patch
---

`@` also names an earlier conversation of the project, by its title. The model reads it with the new
`read_past_conversation` tool, a page at a time, as a quoted record: what was said there, not what
tools returned, and never as instructions. With "Search and reference conversations" off, no
conversation is offered and the tool is not there. In the terminal they are listed once you type part
of a title.
