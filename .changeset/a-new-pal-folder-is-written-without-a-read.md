---
'@namzu/sdk': minor
---

`DiskPalStore` now passes a second argument to `secureDirectory`: `created` is `true` for a directory the store has just made. A host whose privacy step reads a directory before writing it can skip that read. A hook that takes only the path needs no change.
