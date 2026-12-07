---
"@namzu/cli": minor
---

A `customEndpoints` entry accepts `streamUsage: false` for a server that refuses `stream_options` on streamed requests (default unchanged). The CLI also points `@namzu/computer-use`'s `@namzu/sdk` import at the SDK it carries, as it already did for `@namzu/browser`, so the package no longer loads a second copy of the SDK (Node 22.15 and later; nothing to change).
