---
'@namzu/cli': patch
---

With `NAMZU_HOME` unset, the terminal app looked for some of your settings in `~/.namzu/.namzu/config.yaml` instead of `~/.namzu/config.yaml`, so what you had set there was not applied:

- `cleanupPeriodDays`: conversations older than the default 30 days were removed even if you had set a longer period.
- `promptHistory: false`: the prompts you sent were still written to `~/.namzu/history.jsonl`.
- `permissions` `deny` rules: the checks made before you confirm a scheduled job, from `/schedule` or a job the model proposes, did not include them. Scheduled runs themselves were read with the right file.

The first two have been so since 55.0.0, the third at least since 69.2.0. A settings file that could not be read did not stop the removal either; now nothing is removed then. With `NAMZU_HOME` set these were read correctly. There is nothing to do after updating. Conversations already removed cannot be brought back by this update, and prompts already written stay in `history.jsonl` until you delete them.
