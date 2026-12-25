---
'@namzu/desktop': patch
---

Starting the app with a tab whose conversation is no longer on disk could leave "This conversation could not be loaded" over the project's own chat after that tab had closed, or leave the new-conversation screen there in place of the chat. Now the tab closes and the next one shows.
