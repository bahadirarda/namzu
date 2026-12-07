---
'@namzu/cli': minor
---

Auto mode asks less, and its judge changes by default. The default judge is now the side model (`smallModel` route) when the session has one, and the session's own model otherwise; before, it was always the session's own model. Set `permissions.autoMode.judgeModel: session` to keep the old judge, or `permissions.autoMode.model` (which still wins). Default asks (an unlisted browser site, a `web_fetch` domain) and protected-path writes outside the credential, startup, Namzu-settings, skill and git-hook paths no longer ask in Auto; those paths, and a command line the send floor cannot read, still ask a person. Keep asking for everything with `permissions.defaultMode: prompt` or an `ask` rule. After a turn, one dim line counts what Auto allowed and stopped ("Auto mode checked N actions: allowed X, stopped Y"), and Desktop's Auto row reads "Checks each step; asks if risky."
