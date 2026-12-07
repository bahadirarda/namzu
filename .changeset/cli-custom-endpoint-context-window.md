---
'@namzu/cli': minor
---

A custom endpoint can state the context window of its models: `contextWindow` in a `customEndpoints` entry takes one token count for every model it lists, or a count per listed model id (1,000 to 100,000,000). Without it Namzu reads the window from the endpoint's own model list, then from its built-in list of models, then assumes 128,000. `/context` now says where the window came from (settings, the provider, Namzu's built-in list, or a guess) and what sets it on a custom endpoint. Editing an endpoint in Desktop keeps a `contextWindow` written in the settings file.
