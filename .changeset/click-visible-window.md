---
"@namzu/sdk": minor
"@namzu/computer-use": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, a live click with Full access works in any window you can see. The window no longer has to be in front or focused, and a changed title no longer stops the click. The click goes to the window itself, so your pointer stays where it is. It is still refused if the window closed, moved, was minimized or belongs to another process.

Clicks in apps that draw their content in a hidden window of their own, such as Microsoft Teams, are no longer refused everywhere in the window.

`createComputerUseTool` has a new optional `allowUnfocusedClick` option for hosts that use `requireFocusedWindow`. Without it nothing changes.
