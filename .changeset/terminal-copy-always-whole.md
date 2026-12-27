---
'@namzu/cli': minor
---

`/copy` can stop asking which part to copy: the picker's last row, "Always copy the whole reply", saves `tui.copyFullResponse` and copies the whole reply. With the setting on, `/copy` and `/copy <n>` copy the whole reply at once. It is off by default and can be turned off again in `/config`.
