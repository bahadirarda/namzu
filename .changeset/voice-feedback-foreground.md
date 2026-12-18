---
"@namzu/desktop": patch
"@namzu/cli": patch
"@namzu/sdk": minor
---

The live Computer Use bar checks outgoing microphone packets when a reply takes time. It can flag a possible connection issue without saving speech or repeating an action. An empty task result now produces a visible notice.

On macOS, a new spoken request can follow an app launch once the app is verified in front and the operator is idle. The next request resolves its own target. Screen coordinates from before the launch expire. Named tab controls now check for a visible change immediately and wait only if the tab strip is unchanged.

The SDK exposes optional `panelAppFrontmost` metadata for a confirmed app activation.
