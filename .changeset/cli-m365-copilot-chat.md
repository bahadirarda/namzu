---
"@namzu/cli": minor
---

Messages now go to Microsoft 365 Copilot over Namzu's own sign-in (a work or school account with a Copilot licence), with a model menu (Auto, GPT-5.5 and 5.6, Claude, GPT-6), streamed replies, tools for the Claude and GPT-6 models, and plain sentences for throttles, daily allowances and licence refusals that are never retried. Adds the setting `providers.m365copilot.nudge` (default on): one gentle follow-up when a reply says it cannot use the tools. A proxy you named, or one found on the usual ports before you sign in, keeps working as before; once you sign in, a proxy that was only found by probing gives way to the sign-in. Nothing to do. Microsoft has not approved this route and can change or stop it.
