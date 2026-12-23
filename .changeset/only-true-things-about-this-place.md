---
'@namzu/sdk': minor
'@namzu/cli': patch
---

The CLI's system prompt no longer says things that are not true where it runs:

- The memory note names only the memory tools that really wait behind `search_tools`, not the three that are already loaded.
- The line about the `command` tool is sent only to a session that has that tool.
- The `namzu mcp add` advice is sent only where a person types at a terminal session and there is a shell.
- In the desktop application, the model is told to suggest giving the project access to a folder on its Environment page, not `/add dir` or `--add-dir`.
- A run without the browser tools gets a `web_fetch` description and error texts that do not send it to a browser.
- The reply language rule now yields to a stated language preference.

New in the SDK: `createWebFetchTool({ browserTools: false })` builds `web_fetch` without any mention of browser tools. `WebFetchTool` is unchanged.
