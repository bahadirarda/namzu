---
'@namzu/sdk': major
'@namzu/browser': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

**What breaks in the SDK types:** `BrowserActActionName` has a new member, `drag`, `BrowserActAction` has a new member for it, and the `click` member gains `button` and `coordinate`. Code that switches over every member needs the new case.

The agent can now drag from one place to another, right-click, and click at a point of the latest screenshot, in the engine's own browser and in the Desktop's browser pane. The same site permissions, questions and password rules hold as for an ordinary click. For hosts that implement `BrowserHost` themselves: set the new `capabilities.pointer` to be offered these; a host that does not set it is never sent them. The SDK also exports `fitScreenshot`, which fits a picture to the size a model reads.

In the Desktop's browser pane, a screenshot of one of the agent's tabs is no longer cut short once the page has been scrolled.
