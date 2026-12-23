---
'@namzu/sdk': minor
'@namzu/cli': patch
---

A reply no longer sits out the five minute limit after the computer slept or its
network changed. When either happens while a request is waiting for data and
nothing arrives for ten seconds, the request is ended and made again, under the
same rules as any stalled reply: a tool call that had finished is not asked for
or run again. The terminal does this for the reply and for its agents; model
servers on this computer or the local network are left alone, and so are a
chain with fallback providers and Microsoft 365, where every message counts
against an allowance. A network interface that appears beside the others does
not count as a change.

A driver can say the same about itself with the new optional capability
`requestsAreCounted`.

SDK hosts get the same from `query()` when they set `retry.connectionWait`, and
`withStreamIdleTimeout` has a new `watchLink` option. Hosts that set neither
behave as before.
