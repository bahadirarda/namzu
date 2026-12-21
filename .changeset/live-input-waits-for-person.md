---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, a live click, key, text, scroll or drag that meets the person's own key, button or wheel input now waits until that input is over and then goes out once, within the time it had anyway. Before this it was refused at once with cause `'visual_input'`. That cause is now answered only when the person is still busy near the end of that time, or pressed Escape. The input goes to the window it was first meant for, or nowhere: if another window has taken its place meanwhile, it is refused with cause `'visual_owner'`.

New option `personInputIntervenes` on `SubprocessComputerUseHost`. Return false while a turn waits for the person's keys, buttons and scrolling instead of ending on them. Escape still ends it. Without the option nothing changes.
