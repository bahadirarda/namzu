---
'@namzu/sandbox': minor
---

`downloadPalImage` answers the new failure code `image-download-gone` (added to `WslcSetupFailureCode`) for a 404 or 410 on the archive; its detail names the archive file and image. Other 4xx and 5xx answers keep `image-download-failed`. A host that lists every failure code in a `Record<WslcSetupFailureCode, ...>` must add the new key.
