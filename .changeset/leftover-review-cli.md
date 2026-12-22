---
"@namzu/cli": patch
---

Fixes for conversations opened by an app. A plugin turned on during a conversation now lists its commands and skills, and a plugin skill's `${NAMZU_PLUGIN_ROOT}` is filled in. A resumed reply waits for a plugin's tool server before saying what is missing. A plugin switch that cannot be saved in both settings files leaves both as they were. An application taken off the denied list is allowed again from the next message, also in a computer session. A quoted secret in a refusal is redacted, and a GitHub rate limit no longer causes a second pull request question.
