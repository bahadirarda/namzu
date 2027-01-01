---
'@namzu/cli': patch
---

Inside GNU screen the terminal app now draws 256 colours, also when `COLORTERM=truecolor` is inherited from the terminal around it. Screen reads a 24-bit colour as other codes, so rows came out on the wrong background or lost their colour. `FORCE_COLOR=3` keeps 24-bit colour; tmux is drawn for as before.
