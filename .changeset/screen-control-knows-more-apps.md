---
"@namzu/sdk": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

Screen control now recognises more of the programs it must be careful with. In VS Code Insiders and OSS, Kiro, Trae, Antigravity, RustRover, MacVim, Neovide, Zed Preview, Script Editor, Automator, Shortcuts, regedit and AutoHotkey it clicks but does not type, and it never types into cmux or Rio. Dia, Comet, ChatGPT Atlas, Orion, SigmaOS and Zen are treated as browsers, so they follow the Browser windows setting. Before, Namzu could type into a terminal inside several of these and act in those browsers.

With Full access, live voice types in the editor part of Kiro, Trae and Antigravity as it does in VS Code, and not in their terminal. It no longer types in RustRover, MacVim, Neovide, Zed Preview, regedit, AutoHotkey, cmux or Rio.
