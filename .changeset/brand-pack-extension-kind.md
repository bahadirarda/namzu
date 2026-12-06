---
'@namzu/cli': minor
'@namzu/sdk': minor
---

Adds the `brand` extension kind: a data-only pack (signed `.nzx` or a local `brand.json`) that names the product, its small logo and the agent's name. A pack changes words and a small mark only, never a colour: a `brand.accent` key is read and ignored. A wordmark image is drawn only when the pack sets `brand.wordmarkIsFull` to `true`; otherwise the name is drawn as text. `namzu extension add`, `list`, `remove` and `validate` accept it; nothing changes unless a pack is installed. The agent's identity line takes the pack's agent name. `@namzu/sdk/brand` and `@namzu/sdk/brand/text` are new, additive exports.
