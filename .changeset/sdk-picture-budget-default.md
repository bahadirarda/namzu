---
'@namzu/sdk': major
---

The default per-request picture budget (`maxRequestRichContentBytes`) rises from 24 MiB (25165824 bytes) to 64 MiB (67108864 bytes), so a request that used to leave pictures out for size now sends them. A host that wants the old limit sets `maxRequestRichContentBytes: 24 * 1024 * 1024` on the agent or turn config. Also: the prompt over the agent protocol takes up to 40 attachments of 12 MiB each and 64 MiB together (it stopped at 8 files and 3 MiB), and a picture left out of a request only for its size is reported through a `capability_warning` with `contentSource: 'media-budget'`.
