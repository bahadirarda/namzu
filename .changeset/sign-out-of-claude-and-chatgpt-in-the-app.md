---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Settings, Models now has Sign out for a Claude or ChatGPT sign-in that Namzu holds, and it says which other sign-in or key is used afterwards. A sign-in that belongs to another program says whose it is and is never removed. Open conversations stop using a removed sign-in at their next message.

For a connected app: provider rows carry `ownSignIn`, and `namzu/providers/signin/signout` now also takes `anthropic` and `codex`.
