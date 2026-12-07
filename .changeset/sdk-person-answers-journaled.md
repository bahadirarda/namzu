---
'@namzu/sdk': minor
'@namzu/cli': patch
---

A decision a person takes from an approval card is now journaled as theirs. `decision_resolved.resolvedBy` was always `{ kind: 'system', role: 'sys_approval_policy' }`, so a review could not tell a click from an automatic policy. Additive, nothing to change in a host that does not name the person: `approve_tools`, `reject_tools` and `modify_tools` take an optional `answeredBy` actor and `ToolReviewAnswer` takes the same field, the journal reads a `user` actor from it and writes it as `resolvedBy` (the field is not kept on the decision), and the `user` actor takes an optional `displayName`. `generateUserId()` is exported. Policy, recovery and supersede decisions stay `sys_approval_policy`; old journals read as before. The CLI's ACP and Desktop host names the person with a random id minted once in `~/.namzu/user.json`, derived from nothing about the account.
