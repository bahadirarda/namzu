---
'@namzu/sdk': minor
'@namzu/browser': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

The `browser` tool can now read why a page is blank or broken. `read_console` returns what the active tab's page wrote to its console and the errors nothing caught; `read_network` returns the page's requests with their HTTP status or the reason no answer came. Both take `query` to show only matching lines.

What they return is marked as page content. Query values, fragments and sign-in parts of addresses are blanked, also in an address written without its site, as are the values of authorization, cookie and key headers a page prints and text shapes that look like credentials; request and response headers and bodies are never read. Requests are only seen while Namzu is connected to the tab, and none while you hold it.

For hosts that implement `BrowserHost` themselves: set the new `capabilities.pageLog` and answer the two observe actions with `console` or `network` in the result. A host that does not set it is offered neither, but a `switch` over `BrowserObserveAction` that must be exhaustive needs the two new cases.
