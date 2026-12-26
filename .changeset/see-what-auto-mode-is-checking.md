---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

See what auto mode is checking, and why it stopped a call.

While the check judges a call, the terminal's working line and the app's status say `Reviewing
<command or path>`, or the tool's name when the call has neither. A call auto mode kept from running now says why on its own line, without the
directions written for the model; the app names whether auto mode blocked it or could not check it.

`@namzu/sdk` adds the live-only `tool_auto_review` session event (a new member of `SessionEvent`, so
an exhaustive switch over it needs a case), the `auto_review` ACP session update,
`ResumeContext.onAutoReview` and `autoReviewRefusalLine`. The `note` of a refused call's facts is now
that short line for auto mode's refusals.
