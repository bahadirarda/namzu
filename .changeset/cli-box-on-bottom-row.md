---
"@namzu/cli": patch
---

The input box and its status line now stay on the last row of the terminal in the default (non-fullscreen) screen. Before, a short conversation at the start, a closed slash menu or file list, a notice that went away, a resized window and a turn that ended each left empty rows under the status line (up to 15 on a tall window). Now those rows are blank rows above the box, and what is printed above fills them first. Nothing to change; `NAMZU_BOX_AT_BOTTOM=0` in the environment keeps the box where the shorter region ends, as before (it was an opt-in `=1` until now).
