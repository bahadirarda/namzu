---
'@namzu/sdk': minor
'@namzu/cli': minor
---

A turn that a model provider stopped now says why in typed fields. The ACP `turn_ended` update has an optional `failure` (`AcpTurnFailure`: the classified code, the driver's kind, the provider, the HTTP status, whether a resend could work and how long the provider asked to wait), and saved history sent to the desktop app carries the same. `toAcpTurnFailure` is exported. Clients that do not read the field behave as before.
