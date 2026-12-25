---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A message added to a running reply now keeps track of the text you pasted into it, as an ordinary send does, so the model reads it as pasted material and not as your own instructions. `namzu/conversations/input` takes an optional `pasted` list of ranges, and its status answer says `pasted: true` where the host takes it.
