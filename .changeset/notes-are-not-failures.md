---
'@namzu/desktop': patch
---

The diagnostic log no longer records an ordinary answer as a failure. A plugin list or a model list that carries a short note (for example "No plugins are installed for this project.") was written as a warning with the reason "unclassified"; such answers are no longer written to the log at all. Real failures are logged as before.
