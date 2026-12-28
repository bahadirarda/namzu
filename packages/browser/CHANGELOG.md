# @namzu/browser

## 3.9.0

### Minor Changes

- e1f9daf: A development server's page stays in front of the reply that started it: its next look at the browser reads that page, not a tab you have in front, and the page is not closed when the reply ends.

  `BrowserCallOptions` gains `keep`: a host does not close the tab of an `observe` call that sets it when the turn ends. `@namzu/browser` honours it, and there a call that names no turn no longer takes the lead away from the reply whose tab is in use.

## 3.8.0

### Minor Changes

- 7e97c0e: `PlaywrightBrowserHost` has a new method, `endTurn(turnId)`, for a host to call when a turn has ended, finished, failed or stopped. It closes the tabs that turn opened and only read. A tab stays when an act reached its page (one refused because the tab is at another address does not count), it was asked to be shown, it waits for a sign-in or a check, a dialog is open on it, or the person used it or has it in front of them, also where an address the host loaded later replaced the page they used. A tab that cannot be told about stays too, and so does every tab a page or the person opened. A later call that names a closed tab is told there is no such tab, in a browser of the host's own too, where a name it did not hold was taken for the tab in use before. A call that names none, after every page was closed, is told so. Where the close leaves calls on a tab that was kept, the next address opens in a new tab rather than over it. With `keepOpen`, a browser of the host's own closes none. Nothing changes for a host that does not call it.

## 3.7.2

### Patch Changes

- 673c8c5: The notes a page snapshot adds about options not listed and about a cut page state the fact only, so
  a person reading the step is no longer shown directions written for the model. The browser tool's
  description tells the model how to reach the rest.

## 3.7.1

### Patch Changes

- b0c481d: A call that was stopped while Namzu's own browser was starting in place of the Browser pane no longer opens its page there afterwards.

## 3.7.0

### Minor Changes

- c917475: **What breaks in the SDK types:** `BrowserActActionName` has a new member, `drag`, `BrowserActAction` has a new member for it, and the `click` member gains `button` and `coordinate`. Code that switches over every member needs the new case.

  The agent can now drag from one place to another, right-click, and click at a point of the latest screenshot, in the engine's own browser and in the Desktop's browser pane. The same site permissions, questions and password rules hold as for an ordinary click. For hosts that implement `BrowserHost` themselves: set the new `capabilities.pointer` to be offered these; a host that does not set it is never sent them. The SDK also exports `fitScreenshot`, which fits a picture to the size a model reads.

  In the Desktop's browser pane, a screenshot of one of the agent's tabs is no longer cut short once the page has been scrolled.

- c917475: **What breaks in the SDK types:** `BrowserObserveActionName` has a new member, `resize`, and `BrowserObserveAction` has a new member for it. Code that switches over every member needs the new case.

  The agent can now look at a page at phone or tablet size, or a size of its own, and as light or dark, with `browser` `action: "resize"`. It holds for that tab across reloads until set back, and only the agent's own tabs are resized, never one you opened. In the Desktop's browser pane the size shows beside the address, and pressing it puts the page back to the pane's size. For hosts that implement `BrowserHost` themselves: set the new `capabilities.viewport` to be offered it.

- c917475: A host driving a Browser pane can read and use the tabs the person opened there: it lists them, reads the one in front and takes its picture, and clicks, types and navigates on it once the page is allowed. It never presses or types into password or one-time code fields, never fills card fields on the person's page, refuses a press that sends a form unless the call says it sends, deletes or pays, refuses to act on a page the person used since it was read, and does not repeat a press whose outcome is unknown. A tab of the person's is closed only when a call names it. Page text of a frame from another site is left out of a reading. A `PaneChannel` offers this with the new optional `personTabs()` and `useTab(tabId)`; a channel without them behaves as before. New: `PlaywrightBrowserHost.mayActPage(tab, origin)`, and the types `PaneListedTab`, `PaneListing` and `PaneAccess`.

  When a named target is unclear, the listed candidates are named by their labels and no longer by what was typed into them, and a press the driver could not finish after sending is reported as outcome unknown rather than safe to retry.

  The host implements `describeAct` and `checkBeforeReview`. A field that was a password field in a document stays one for reads, pictures and typing, also after a page's own control shows it as text. Card number, security code and expiry fields are hidden on the driver's own tabs of a Browser pane as well. A tab of the person's with something typed in it is not reloaded, replaced or closed; an address asked for it opens in a new tab. A choice the person makes in a list in the meantime is left as they made it. New optional `pressed` on `PaneTabState`. A send, delete or payment is not made where what the form would send, or where to, is no longer what the person was asked about. What the person typed is kept on the driver's own tabs as well, after they used one.

### Patch Changes

- c917475: A tab or window that opens because Namzu pressed something on your page is now one of Namzu's tabs, which it can read and close. It used to count as yours and stayed behind. The site rules hold for it as for Namzu’s other tabs: a window the page opens by script for a site that was not allowed can stay empty. One that opens after you pressed or typed on the page yourself is still yours.

## 3.6.0

### Minor Changes

- ca41a3d: **What breaks in the SDK types:** `BrowserObserveAction` has two new members, `read_console` and `read_network`. Code that switches over every member needs the two new cases.

  The `browser` tool can now read why a page is blank or broken. `read_console` returns what the active tab's page wrote to its console and the errors nothing caught; `read_network` returns the page's requests with their HTTP status or the reason no answer came. Both take `query` to show only matching lines.

  What they return is marked as page content. Query values, fragments and sign-in parts of addresses are blanked, also in an address written without its site, as are the values of authorization, cookie and key headers a page prints and text shapes that look like credentials; request and response headers and bodies are never read. Requests are only seen while Namzu is connected to the tab, and none while you hold it.

  For hosts that implement `BrowserHost` themselves: set the new `capabilities.pageLog` and answer the two observe actions with `console` or `network` in the result. A host that does not set it is offered neither.

### Patch Changes

- ca41a3d: A page you ask the desktop app to open or show now goes to its Browser pane, where the model looks at what loaded, puts that tab in front of you and then says so. Your own browser is still used when you ask for it. In the terminal nothing about opening a page changes.

  The Browser pane opens on that tab, also when you had closed it, and in a narrow window it lies over the conversation. The window is not brought over another app. A tab you have taken over or are typing in stays on screen, and so does a pane you are typing in that the Browser pane would cover or replace. In a conversation you are not looking at nothing moves: the tab is the one selected there.

  A tab Namzu opens now stays behind the one in the pane until it is asked to show it, so pages the model only reads for itself do not come forward. The first tab it opens in a conversation still opens the pane, as before. With several windows, that tab goes to the window that has the conversation.

  The model is also told to try an address directly only once, then use the site's own search, and to keep the shell for what no other tool covers. With computer use on and the Browser pane, an open browser window of yours is the target only when it is the one you mean, and a reply without the browser tool is no longer told how to use it.

  In `@namzu/sdk`, the `browser` tool's `tabs` call takes an optional `show` with `op: 'select'`, which a `BrowserHost` receives to mean the person should see the tab, and its one-line summary now says that it shows pages and reads them (for a browser with no window: opens and reads them).

## 3.5.1

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
