---
'@namzu/cli': patch
---

A `[permissions]` deny of a browser tool now holds when more than one settings file has permission rules. Desktop conversations and `namzu exec` decided such a call by the site rules alone, so the page could be opened or pressed although one of the files denied it.
