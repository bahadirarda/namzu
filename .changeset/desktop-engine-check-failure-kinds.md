---
'@namzu/desktop': patch
---

Settings ▸ Updates no longer marks every program "Could not check" after one failed attempt. The update server is asked up to three times when the network fails or it answers 429 or a 5xx; a failed check keeps the earlier answers (an answer older than a week shows as "Newest known" with its date); and the note above the list says whether the network or the update server failed, with the time of the last good answer.
