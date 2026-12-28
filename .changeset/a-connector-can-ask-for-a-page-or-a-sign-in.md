---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A connected server can now ask you to open a page: the terminal and the app show who asks, the message and the address, and open it only when you agree. When a call is refused for lack of a sign-in, you are offered one and the call is made again. The app shows a line in the conversation while a service asks you something.

SDK: a resource or prompt tool that fails with HTTP 401 says so in `data.code` (`mcp_sign_in_required`). `MCPClientConfig.onUrlElicitation` answers URL-mode requests; with it set the client declares the `url` elicitation mode.
