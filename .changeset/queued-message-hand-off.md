---
'@namzu/desktop': patch
---

Waiting messages hold up under timing: a queued follow-up starts on the model chosen when it was written; Stop pressed while "Send now" is still asking the engine wins; a message removed or edited during that moment is not sent as it was; one the running reply turns out not to have received goes back to its place in the list; editing a queued message keeps its pasted stretches valid; and a crash no longer brings a queued message back twice. Typed drafts are written within half a second.
