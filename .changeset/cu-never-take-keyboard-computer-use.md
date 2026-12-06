---
'@namzu/computer-use': minor
---

New `foreground` policy for `SubprocessComputerUseHost` (`foreground.policy`, a function read at every action) and for `ForegroundLadder`/`createWindowsForegroundLadder` (`policy`), type `ForegroundPolicy` (`ask`, `never`, `allow`). Without it nothing changes (`ask`). With `never`, a display click, typing or key, `focusWindow`, and any burst that needs the real keyboard or mouse are not sent: the result is `not_delivered` and safe to retry, with the fixed text `FOREGROUND_NEVER_TEXT`, and the ladder's block code is `refused_by_setting`, returned before the helper, the screen lease or any window raise. On Linux, which has only real input, `never` also refuses window actions. With `allow`, the ladder waits for the same still moment but does not ask. A caller that switches on `ForegroundBlockCode` gets one new member, `refused_by_setting`; handle it like the other blocks (nothing was sent).
