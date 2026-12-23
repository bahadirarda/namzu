---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A thread's request for approval now reaches you even when the project conversation is not replying. The card
in the project conversation says which thread asks and can open it, stays up after the reply ends or is
stopped, and Namzu notifies you. **Allow for this thread** on that card covers that thread only; a
project conversation's own card now says that its standing yes covers the conversation and its threads. A later thread that takes the same name is asked again.

SDK: `ACPServer` gains `askSessionPermission`, which asks the person of an open session outside any
prompt, and the `teammate` of `session/request_permission` may carry `title`, `sessionId` and
`detached` (type `AcpPermissionTeammate`). Older clients ignore them.
