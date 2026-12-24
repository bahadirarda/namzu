---
'@namzu/desktop': patch
---

Starting the app with a tab whose conversation is no longer on disk now closes that tab. Before, the tab could stay open under "Stop this conversation's active work before removing it", or close under "This conversation moved to another window".
