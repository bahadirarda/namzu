---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

`web_fetch` no longer ends the whole process when a site answers with a status outside 200 to 599 (a social network answers bots with 999). Before, the host died, the turn showed "Work incomplete" and every tool of the same batch showed "Interrupted". Now the tool says the site refused the request and that the page needs a signed-in browser. Nothing for a caller to change.
