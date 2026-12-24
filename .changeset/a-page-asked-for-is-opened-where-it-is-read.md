---
'@namzu/sdk': minor
'@namzu/browser': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A page you ask the desktop app to open or show now goes to its Browser pane, where the model looks at what loaded, puts that tab in front of you and then says so. Your own browser is still used when you ask for it. In the terminal nothing about opening a page changes.

The Browser pane opens on that tab, also when you had closed it, and in a narrow window it lies over the conversation. The window is not brought over another app. A tab you have taken over or are typing in stays on screen, and so does a pane you are typing in that the Browser pane would cover or replace. In a conversation you are not looking at nothing moves: the tab is the one selected there.

A tab Namzu opens now stays behind the one in the pane until it is asked to show it, so pages the model only reads for itself do not come forward. The first tab it opens in a conversation still opens the pane, as before. With several windows, that tab goes to the window that has the conversation.

The model is also told to try an address directly only once, then use the site's own search, and to keep the shell for what no other tool covers. With computer use on and the Browser pane, an open browser window of yours is the target only when it is the one you mean, and a reply without the browser tool is no longer told how to use it.

In `@namzu/sdk`, the `browser` tool's `tabs` call takes an optional `show` with `op: 'select'`, which a `BrowserHost` receives to mean the person should see the tab, and its one-line summary now says that it shows pages and reads them (for a browser with no window: opens and reads them).
