---
'@namzu/sdk': patch
'@namzu/cli': patch
---

A request moved to another model during a turn (a model picked while a reply runs, or a refusal fallback) no longer carries the reasoning effort when the provider names no levels for the new model but does for the old one. Before, the level went along unchanged and a driver that refuses it, Anthropic among them, failed the reply.
