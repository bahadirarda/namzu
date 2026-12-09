---
"@namzu/cli": minor
---

New value `os` for `NAMZU_CREDENTIAL_STORE` and the `credentialStore` setting: sign-ins and keys are kept in the macOS Keychain or the Linux Secret Service instead of a plain file. Nothing changes unless you set it: `auto` is still the plain file. Where the store cannot be used (the command is missing, there is no Secret Service running as in WSL or over SSH, it is locked or refuses access) Namzu says so and keeps nothing, never a plain file; set `NAMZU_CREDENTIAL_STORE=file` to use one. Sign-ins already in the plain files are not moved in this release, so with `os` set an existing sign-in is found only after you sign in again. `namzu auth status` and Settings name the store in the `stored in` line.
