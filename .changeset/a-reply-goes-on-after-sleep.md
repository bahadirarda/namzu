---
'@namzu/sdk': minor
'@namzu/cli': patch
---

A reply no longer sits out the five minute limit after the computer slept or its
network changed. When either happens while a request is waiting for data and
nothing arrives for ten seconds, the request is ended and made again, under the
same rules as any stalled reply: a tool call that had finished is not asked for
or run again. The terminal does this for the reply and for its agents. It leaves
alone model servers on this computer or the local network, chains with fallback
providers, and Microsoft 365, where every message counts against an allowance. A
network interface that appears beside the others does not count as a change.

SDK hosts get the same from `query()` when they set `retry.connectionWait`, and
`withStreamIdleTimeout` has a new `watchLink` option. Hosts that set neither
behave as before. A driver whose requests count against an allowance can set the
new optional capability `requestsAreCounted` to be left alone.
