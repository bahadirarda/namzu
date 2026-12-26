---
'@namzu/cli': minor
---

The reply to an app that reads one changed file (`namzu/project/diff` and `namzu/project/index-diff`) has a new `picture` field for a PNG, JPEG, GIF, WebP, AVIF, BMP or ICO: both sides as data URLs. `binary` stays `true` beside it, so an app that draws no picture behaves as before. In the file lists a changed picture now keeps its own status (`modified`, `added` or `deleted`) where it was listed as `binary`.
