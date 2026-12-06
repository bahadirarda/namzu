---
"@namzu/cli": patch
---

Saving a setting on Windows no longer starts six helper processes: the settings folder is proved private once per process, and each later save writes the file without asking Windows again. A folder Windows refuses is still saved to, as before. Nothing to change on your side.
