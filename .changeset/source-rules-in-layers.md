---
'@namzu/sdk': minor
'@namzu/cli': patch
---

A `sources` deny or ask rule now applies when permission rules come from more than one file: the tool's source was not passed on to the combined rule, so such a call could be allowed. In the SDK, a `predicate` rule is now given the call's `toolSource`.
