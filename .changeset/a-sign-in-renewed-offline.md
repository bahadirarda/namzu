---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Being unable to renew a Claude or ChatGPT sign-in because there is no answer (offline, a time limit, a busy service, or another Namzu window still renewing) is now treated as a lost connection: the reply starts, and each of its requests tries the renewal again, instead of failing at once. A sign-in the service really refuses still asks you to sign in again, and a refusal that is not about the grant no longer looks like a network problem.

The same holds for a saved additional ChatGPT account, which no longer keeps a session from opening, for a model chosen for an agent, and for a renewal whose answer is cut off on the way back.
