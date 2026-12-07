---
'@namzu/sdk': minor
---

A predicate authorization rule can set `personOnlyAsk` (a sentence). When its `decide` returns `review`, the call carries `authorization.personOnly` and the question can only be answered by a person: every review mode except `bypass` asks it (the classifier mode included), and a remembered "approve all", a rule that allows the tool, a hook's allow and a skill's grant do not answer it. With nobody to ask, the call is refused with that sentence. Existing rules and modes are unchanged. The bash tool's description now says to write a script with `write` and run it as its own command.
