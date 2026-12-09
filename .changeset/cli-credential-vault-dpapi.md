---
"@namzu/cli": minor
---

Add `NAMZU_CREDENTIAL_STORE=os` and the `credentialStore` value `os`: on Windows, sign-ins and keys are protected with Windows data protection (current user, no prompt) through the Windows helper `namzu-native.exe` that Namzu Desktop installs, and kept as encrypted files in the private `secrets` folder. With no helper, `os` says so and stores nothing; it never writes a plain file. Off Windows `os` keeps nothing and says so. `auto` is unchanged (the plain file), so nothing changes unless you choose `os`. A config that validated before still does; a tool that reads `credentialStore` as `auto | file | none` should also accept `os`.
