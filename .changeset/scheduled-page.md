---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The Scheduled tasks page matches the reference layout and gains a Set up manually dialog; the "installed but not answering" line no longer sits on an empty page, and turning on background runs is now checked.

For callers of the desktop host: `namzu/schedule/create` is new (additive), `namzu/schedule/service` may carry a `reason`, and `namzu/schedule/service/set` accepts `repair: true` with `enabled: true`. Turning the service on now answers `ok: false` (and removes the task it made) when no daemon heartbeat appears within 15 seconds; before, it reported success after the task was only registered. Nothing to change in your code to keep the old calls; expect the refusal where the system will not start the task.
