---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Screen control now recognises more of the programs it must be careful with. In VS Code Insiders and OSS, Kiro, Trae, Antigravity, RustRover, MacVim, Neovide, Zed Preview, Script Editor, Automator, Shortcuts, regedit and AutoHotkey it clicks but does not type, and it never types into cmux or Rio. Dia, Comet, ChatGPT Atlas, Orion, SigmaOS and Zen are treated as browsers, so they follow the Browser windows setting. Before, Namzu could type into a terminal inside several of these and act in those browsers.

With Full access, live voice types in the editor part of Kiro, Trae and Antigravity as it does in VS Code, and not in their terminal. It no longer types in RustRover, MacVim, Neovide, Zed Preview, regedit, AutoHotkey, cmux or Rio.

The same rules now hold in four places where they did not: a drag is checked at both of its ends; a control named by reference is checked even when its window was never listed, and is not acted on when its application cannot be told, also on a host that lists no windows (its `ui_snapshot` has to name the application); with a Denied apps list, a click or drag that follows another step in the same batch is judged again by the window then under it; on a Mac set to another language, an app whose name the system translates is also judged by its file name (with a newly built Mac helper); and on Windows without the driver, the window in front is now read, so nothing is typed into a terminal or an editor there.

One thing to check before upgrading: on those two Windows fallback backends, typing is refused when the window in front, or the program it belongs to, cannot be read (keys that only move a page still go to a browser that may only be looked at), and with the PowerShell backend each click or keystroke takes about a second longer for that reading.

New (`@namzu/sdk`, additive): `WindowInfo.bundleName` and `ComputerUseCapabilities.frontWindow`.
