---
"@namzu/cli": patch
---

A Claude or ChatGPT sign-in is no longer lost while Namzu renews it, and it is renewed during a long reply too. The sign-in is checked before every request, a Claude one is renewed five minutes before it ends, and one the service refuses early is renewed once and the request sent again. Two windows no longer renew at once, a lock that a crash left on the same system is removed, and a fallback provider with a sign-in of its own no longer receives the main provider's.

Closing Namzu now waits for a renewal to be saved: usually a moment, about 40 seconds when the service does not answer. `namzu auth login`, `/login` and `/auth` stop before opening the browser when a sign-in cannot be stored. A renewed ChatGPT sign-in that names another account is refused.
