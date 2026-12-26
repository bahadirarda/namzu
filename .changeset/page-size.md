---
'@namzu/sdk': major
'@namzu/browser': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

**What breaks in the SDK types:** `BrowserObserveActionName` has a new member, `resize`, and `BrowserObserveAction` has a new member for it. Code that switches over every member needs the new case.

The agent can now look at a page at phone or tablet size, or a size of its own, and as light or dark, with `browser` `action: "resize"`. It holds for that tab across reloads until set back, and only the agent's own tabs are resized, never one you opened. In the Desktop's browser pane the size shows beside the address, and pressing it puts the page back to the pane's size. For hosts that implement `BrowserHost` themselves: set the new `capabilities.viewport` to be offered it.
