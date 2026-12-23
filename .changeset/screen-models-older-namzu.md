---
'@namzu/cli': patch
'@namzu/desktop': patch
---

The two screen models of `decision` mode, `computerUse.fastModel` and `computerUse.reasoningModel`, are saved in `config.yaml` as `fast` and `reasoning` under `computerUseModels`. An older Namzu that shares the folder ignores that, where it would not start on a `computerUse` key it does not know. A file that has them under `computerUse` is still read; if you write them by hand, use `computerUseModels` to keep an older version starting.
