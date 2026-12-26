---
"@namzu/openai": minor
---

The ChatGPT sign-in driver now reads each model's tool mode from the model list and reports it through `resolveToolMode`. A host can use it to offer a program tool only to the models that ask for one.
