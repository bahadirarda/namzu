---
"@namzu/cli": minor
---

New: `NAMZU_CREDENTIAL_STORE=auto|file|none` and the matching `credentialStore` setting (the variable wins). `auto`, the default, is the plain owner-only file Namzu has always used, in the same places, so nothing you have today changes. `none` stores nothing and reads nothing from disk: credentials come only from environment variables, and a sign-in says plainly that it was not stored because credential storage is off. `namzu auth status` now prints a `stored in:` line under each sign-in or key Namzu stores (plain file, owner-only, the path), with one note that this build keeps sign-ins in a plain file, and its `--json` rows gain an optional `storedIn` field. Sign-ins and keys are now reached through one credential vault inside the CLI; there is no new public export.
