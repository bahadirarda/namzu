---
'@namzu/desktop': patch
'@namzu/cli': minor
'@namzu/sdk': minor
---

A reply that did not go as asked is now described truthfully. A reply lost because the app or its engine stopped unexpectedly says it was interrupted, instead of "You continued without this reply". While the conversation cannot be saved (a full disk, a used-up quota, a read-only folder) a line says so, and says afterwards if anything was lost. When a model declines, a line names it and what is being tried, and only says another model answered once it has. A connection that breaks part way through a reply says the connection was lost, not that the service could not be reached.

SDK: the ACP turn failure (`AcpTurnFailure`) has a new optional field `cutOff`, set when part of the reply had arrived before the connection was lost.
