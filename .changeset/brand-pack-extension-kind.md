---
'@namzu/cli': minor
'@namzu/sdk': minor
---

Adds the `brand` extension kind: a data-only pack (signed `.nzx` or a local `brand.json`) that names the product, its wordmark, accent colour and the agent's name. `namzu extension add`, `list`, `remove` and `validate` accept it; nothing changes unless a pack is installed. The agent's identity line takes the pack's agent name. `@namzu/sdk/brand` and `@namzu/sdk/brand/text` are new, additive exports.
