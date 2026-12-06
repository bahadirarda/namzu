---
'@namzu/desktop': patch
'@namzu/cli': minor
---

On Windows, when there is no usable Claude Code or Codex sign-in in your Windows account, Namzu now also looks in the WSL distributions that are already running and uses the sign-in it finds there, in place; a stopped distribution is never started, and a credential is never copied out of WSL. The provider list gains two optional fields, `fromWsl` (the distribution in use) and `wslStopped` (stopped distributions that may hold a sign-in); nothing existing changes. In Desktop, a conversation on Namzu's own provider never shows terminal sign-in advice any more. The card for an expired Claude sign-in has Sign in to Claude (opens the browser, takes the pasted code, then tries the failed reply again), Use another model, and a Retry that says "Still signed out" when nothing changed. Settings, under Models, says when a sign-in comes from WSL.
