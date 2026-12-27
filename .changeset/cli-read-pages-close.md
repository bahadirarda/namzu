---
'@namzu/cli': minor
---

When a reply ends, finished, failed or stopped, the browser tabs it opened and only read are now closed, in the Browser pane and in Namzu's own browser window. Tabs it filled in or clicked in, tabs shown to you, pages waiting for a sign-in and tabs you used stay open, and the next address Namzu opens is not loaded over a tab that was kept. A reply that waits for your answer keeps its tabs until it ends. With `browser.keepOpen` on, Namzu's own browser window keeps every tab. A page you ask Namzu to open is meant to be shown to you, so it stays; to keep any other page, ask Namzu to show it.
