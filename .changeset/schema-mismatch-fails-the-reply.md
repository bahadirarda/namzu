---
'@namzu/anthropic': patch
'@namzu/sdk': patch
---

A reply that the service could not make match the requested format (`stop_reason: "schema_enforcement_failed"`) now fails, with the provider code `schema_enforcement_failed`; before, it read as a finished answer. Its tool calls do not run, the request is not sent again by itself, and the tokens it spent are still counted in the turn's usage and cost. A fallback chain does not ask its next provider in its place.
