---
"@namzu/cli": patch
---

A project's settings files (`namzu.config.json`, `.namzu/settings.json`, `.namzu/settings.local.json`) may not set some keys, such as the model, the effort or fast mode, and Namzu used to drop them without a word. It now says at start which keys each file held that were ignored and where to set them, and `/config sources` lists the same lines.
