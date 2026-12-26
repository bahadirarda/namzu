---
"@namzu/sdk": minor
---

`withNonInteractiveEnv` is now exported: it returns an environment in which git, SSH and `gh` fail
at once instead of waiting for a password or a confirmation nobody can type.
