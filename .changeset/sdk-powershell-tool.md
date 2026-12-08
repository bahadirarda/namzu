---
'@namzu/sdk': minor
---

Adds a `powershell` tool (`PowerShellTool`, `getPowerShellTools`, `setPowerShellToolSetting`) and an additive `commandLanguage: 'powershell'` on `ToolDefinition`. Nothing changes for a host that does not mount it. A host that wants it adds `getPowerShellTools()` to its tool list; it returns nothing where no PowerShell is found or in a sandboxed turn.
