---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A file a connected server returns is now saved in a folder for the conversation, and the reply names its path. A tool that declares file inputs (`anthropic/fileInputs`) receives the file itself: you are asked before the first file goes to each connector. Only files the conversation may read are sent, up to 7 MiB each; a rule that asks before a file is read asks before it is sent. Reading a server's resource now gives the model its text, and saves a binary one, where both came back empty before.

SDK: MCP toolsets accept `files` hooks (`McpFileHooks`), and `declaredFileInputs` is exported.
