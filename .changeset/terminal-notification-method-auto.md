---
'@namzu/cli': major
---

`tui.notificationMethod` has a new value, `auto`, and it is now the default. It sends Kitty and Ghostty their own notifications, iTerm2, Warp and WezTerm an OSC 9 notice, and rings the bell in a terminal that shows no notices. Inside tmux the notice is wrapped so tmux can pass it on (with its `allow-passthrough` option). The default used to be `osc9`: set `tui.notificationMethod: osc9` to keep it.
