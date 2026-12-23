---
'@namzu/sdk': minor
---

Two additive exports: `redactSecrets(text)`, which replaces what looks like a credential in a piece of
text before it is logged or kept, and `subscriptionAccountScope(email, planType, accountId)`, a short name
for a ChatGPT sign-in that holds no address, for keeping what belongs to one account from another. A
workspace plan needs the account id; without it there is no name.
