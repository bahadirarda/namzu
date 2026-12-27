---
'@namzu/cli': major
---

In the full-screen view, a right click with nothing selected now pastes the clipboard into the message box on Windows, WSL and Linux. It stays out over SSH, in the VS Code terminal and where mouse clicks are off (`tui.mouse`). The new setting is `tui.rightClickPaste: auto | on | off` (the "Right-click paste" row under Input in `/config`): set it to `off` to keep the old behaviour, or `on` to have it on a Mac too.
