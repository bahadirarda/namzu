---
'@namzu/cli': minor
---

A shell command's permission question has one more answer, "Yes, and switch to
auto mode": it runs the command and puts the conversation in auto mode, where a
second model then decides questions like this one. The answer is there when the
session may use auto mode and is asking before changes or accepting edits. It is
not offered for a plan, for sharing your screen, for a command that reaches past
the working folder or the sandbox, one your rules say to ask about, one shown
only in part, or a scheduled run's question.

It stands above "No", so where it is offered "No" has a number one higher than
before. `n` and Escape still refuse.
