---
'@namzu/sdk': minor
'@namzu/browser': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

A development server's page stays in front of the reply that started it: its next look at the browser reads that page, not a tab you have in front, and the page is not closed when the reply ends.

`BrowserCallOptions` gains `keep`: a host does not close the tab of an `observe` call that sets it when the turn ends. `@namzu/browser` honours it, and there a call that names no turn no longer takes the lead away from the reply whose tab is in use.
