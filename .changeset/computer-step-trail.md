---
"@namzu/computer-use": minor
"@namzu/cli": minor
"@namzu/desktop": patch
---

Computer use keeps a step trail you can read afterwards. Nothing breaks and no default narrows: the new setting `computerUse.trail` is `text` unless you change it, which keeps one line per step the agent took on your screen (what it did, in which app, whether it worked; typed text only as a character count, never field values, addresses cut to their host). Set it to `off` to keep nothing, or to `pictures` to also keep small pictures of the screen (off until you choose them). Read the lines with `namzu computer trail`; Namzu Desktop lists them under "What I did" in the Session pane. `@namzu/computer-use` exports `createTrailStore`, `readTrail`, `formatTrailRow` and the `trail` option of `SubprocessComputerUseHost`.
