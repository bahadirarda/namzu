---
'@namzu/sdk': minor
---

The `bash` tool's call facts now carry the model's `description` of the command (`ToolFacts` command variant, optional `description`), so a host can title the step with it. Nothing breaks: the field is optional and absent when the model gave none.
