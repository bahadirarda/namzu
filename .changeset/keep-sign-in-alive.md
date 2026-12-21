---
"@namzu/cli": patch
---

A Claude or ChatGPT sign-in no longer gets lost while Namzu renews it, and it is renewed during a long reply too.

- Cancelling a reply, or closing Namzu, while a sign-in was being renewed could throw the new sign-in away after the old one had already been used up, so you had to sign in again. The renewal is now always finished and saved. Closing Namzu waits for it: usually a moment, about 40 seconds when the service does not answer. It says so when it takes longer than a second.
- Two Namzu windows no longer renew the same sign-in at once. The second one waits and uses what the first one saved.
- Before a renewal, Namzu checks that the new sign-in can be saved. If it cannot, nothing is used up: the present sign-in goes on until it ends, and then Namzu says what is in the way.
- The sign-in is checked before every request to the model. Before, it was checked only when you sent a message, so a reply that outlived it failed half way. A Claude sign-in is now renewed five minutes before it ends instead of one. A sign-in the service refuses early is renewed once and the request is sent again.
- A lock on the sign-in store left by a Namzu that crashed is now removed. Before, every sign-in and renewal failed until you deleted the file. A lock made on another computer, or in another system such as WSL, is still left for you to remove.
- `namzu auth login`, `/login` and `/auth` now check that a sign-in can be kept before they open the browser. When it cannot, for example with `NAMZU_CREDENTIAL_STORE=none`, they say so and stop. Before, you found out after signing in. `namzu mcp login` also says when credential storage is off.
- A fallback provider with a sign-in of its own no longer receives the main provider's sign-in.
