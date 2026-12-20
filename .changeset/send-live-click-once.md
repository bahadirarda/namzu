---
"@namzu/sdk": minor
"@namzu/computer-use": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, a live click with Full access is sent without taking a picture of the window first or after. The window and the control are still checked right before the click.

A click that went out is now reported as "Click sent." Before, the panel could say that it could not verify the click, because the screen picture it came from had expired while the result was read. If nothing confirms that the click went out, the panel still says so.

An error from a finished task now leaves the panel after 12 seconds. A short sound after you finish speaking no longer cancels the request.

`ComputerUseHost` has a new optional, experimental `bindWindow` method that names a window for one click without a picture. `createComputerUseTool` has a new optional `bindWithoutPicture` option that uses it. Without them nothing changes.
