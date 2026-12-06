---
'@namzu/sdk': patch
---

A session writer lease that keeps failing to renew now ends the turn once the lease's lifetime has passed without a successful renewal. Short failures inside the lifetime (a virus scan or sync client holding the file) still keep the lease and retry; a takeover or stale fence still stops the turn at once. Nothing to change in callers.
