---
'@namzu/sdk': patch
'@namzu/cli': patch
---

A page you ask the desktop app to open or show now goes to its Browser pane, where the model looks at what loaded before saying so. Your own browser is still used when you ask for it. In the terminal nothing about opening a page changes.

The model is also told to try an address directly only once, then use the site's own search, and to keep the shell for what no other tool covers.

In `@namzu/sdk`, the one-line summary of the `browser` tool now says that it shows pages and reads them (for a browser with no window: opens and reads them).
