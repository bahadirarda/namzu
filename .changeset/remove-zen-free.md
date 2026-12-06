---
'@namzu/zen': major
'@namzu/cli': major
'@namzu/sdk': patch
'@namzu/desktop': patch
---

The keyless Zen free models are removed, because the free route no longer works.

`@namzu/zen` (major): `new ZenProvider()` with a missing, blank or `public` `apiKey` now throws `Zen requires an API key.` (it used to run anonymously, defaulting to `space-bunny-free`); the default model is `glm-5.3-flash`. Removed exports: `ZEN_FREE_TIER_BASE_URL`, `isExperimentalFreeZenModel` from `@namzu/zen/catalogue`, and the `ZenModel.supportsAnonymousAccess` field (the bundled snapshot and the catalogue generator no longer carry it; a saved catalogue that still has the key is read and the key dropped). What to do: pass `apiKey` from opencode.ai/zen. Models priced at zero stay listed as ordinary models and are called with your key.

`@namzu/cli` (major, changed defaults): with nothing connected there is no automatic model any more, so a fresh install opens the setup screen instead of starting on Zen; `OPENCODE_API_KEY=public` is treated as no key; `--provider zen --model <free id>` without a Zen key fails with the missing-credential message; the Zen registry default is `glm-5.3-flash` and it requires a key; `isAnonymousZen` is no longer exported. The model-list `group`, the connection `state: 'free'` / `how: 'free'` and the `anonymous` flag are gone from the Desktop host wire (an older Desktop ignores them). A saved choice of a free Zen model with no Zen key is cleared once at the next start with "The free models were removed. Connect a model to continue." What to do: connect a provider (a sign-in, an API key, or a local server), or set `OPENCODE_API_KEY` to a real Zen key.

`@namzu/desktop` (patch): a computer with nothing connected shows "Connect a model to start" with a Connect a model button; the first-open free-model note, the Settings free row and the free-model 403 copy are gone.

`@namzu/sdk` (patch): a note in the agents guide no longer describes the keyless route.
