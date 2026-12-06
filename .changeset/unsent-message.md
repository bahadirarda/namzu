---
"@namzu/sdk": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

A message that failed before its reply started is now shown as not sent. The host tells Desktop when a prompt never reached its conversation, and Desktop draws the message muted with a "Not sent" mark and a Send again button, puts its text back in an empty message box, and no longer says "Your message is saved" or offers Try again when nothing was saved. Nothing to change on upgrade.
