---
'@namzu/sdk': minor
---

New: `readLoginPath` asks the person's login shell for its `PATH`, and `mergeLoginPath` adds its folders to another one. For a program that was started without a shell, such as an app opened from Finder. `loginPathDisabled` says whether `NAMZU_DISABLE_LOGIN_PATH` turns this off. Type: `LoginPathReadOptions`.
