---
'@namzu/sdk': minor
---

A `bash` command whose whole output is one `data:image/png|jpeg|gif|webp;base64,...` block (under 20 MiB, nothing else printed) now returns the picture to the model as an image, like an image `read`, instead of megabytes of base64 text; a provider that takes no images in tool results gets a note with the type and size. Any other output is unchanged.

A background job that prints past its output file cap (256 MiB) is no longer stopped. It runs on, the registry stops writing its file, which ends with `[output past 256 MiB was not kept]`, and the exit notice adds the same words. `BackgroundJob` gains the optional `outputNotKept` field. A host that relied on `stoppedBecause` being set for an output overrun should read `outputNotKept` instead; `stoppedBecause` is still set for the wall-clock limit.
