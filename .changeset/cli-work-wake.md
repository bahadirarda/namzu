---
"@namzu/cli": minor
---

Adds `namzu/work/ended`, told to an app that offers `namzu/workflows` when a background command ends while no turn is reading, and the wake prompt that app sends back (`\u0001work-ended`), so an idle Desktop conversation reports finished background commands like it reports a finished workflow. Nothing changes for an app that does not offer `namzu/workflows`.
