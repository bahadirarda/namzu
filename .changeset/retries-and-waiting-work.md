---
"@namzu/desktop": patch
"@namzu/cli": patch
---

Trying a reply again now goes by what the message box shows at that moment. If you switched from Full access to Ask first, the retry asks, and a mode changed while a reply is still being made ready applies to that reply. Messages queued during a retry start when it succeeds and stay waiting when it fails, and Send now works during it. Pressing Stop also holds back a follow-up that was still on its way. Retry and Send again keep what you pasted marked as pasted.

Switching to Full access now answers a Computer Use question already on screen. After you replace or remove a saved API key, an open conversation uses the new one from its next message; one with background work still running changes once that work ends.

An update no longer restarts over an unsent screen recording, copied document, large picture or half-edited waiting message. Editing a long last message after a restart brings its pictures back. A token limit written for a workflow, such as `+500k`, inside an attached file is no longer taken as yours.
