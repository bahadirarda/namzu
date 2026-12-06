---
'@namzu/cli': minor
---

The `namzu/session/usage` notification the desktop host sends gains an optional `turnTokens` field: when a turn ends, `{ turnId, input, output, cacheWrite, cacheRead }` for that turn, only when the engine counted tokens. A client that does not read the field is unaffected, and no existing field changes. `input` is the prompt without its cache share.

`namzu acp` also accepts `--add-dir <path>` (repeatable): every conversation the host opens lets the file tools reach those folders, checked and made canonical when the conversation opens. Before, `acp` refused any argument but `--desktop`; a caller that relied on that refusal now gets the folders.
