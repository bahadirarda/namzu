---
'@namzu/sdk': major
'@namzu/browser': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

**What breaks in the SDK types:** `BrowserObserveAction` has two new members, `read_console` and `read_network`. Code that switches over every member needs the two new cases.

The `browser` tool can now read why a page is blank or broken. `read_console` returns what the active tab's page wrote to its console and the errors nothing caught; `read_network` returns the page's requests with their HTTP status or the reason no answer came. Both take `query` to show only matching lines.

What they return is marked as page content. Query values, fragments and sign-in parts of addresses are blanked, also in an address written without its site, as are the values of authorization, cookie and key headers a page prints and text shapes that look like credentials; request and response headers and bodies are never read. Requests are only seen while Namzu is connected to the tab, and none while you hold it.

For hosts that implement `BrowserHost` themselves: set the new `capabilities.pageLog` and answer the two observe actions with `console` or `network` in the result. A host that does not set it is offered neither.
