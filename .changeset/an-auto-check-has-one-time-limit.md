---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Auto mode gives one safety check 90 seconds in all. A check that stopped answering could hold a step for over three minutes before it was refused, and twice that before you were asked. A check that is slow but still answering is stopped at 90 seconds too, and counts as one with no verdict. Each attempt that is tried again is now written to the log.

For SDK hosts: `createAutoReviewClassifier` takes a new optional `deadlineMs`, the longest one review may take across both passes and every retry. Without it only the per-pass limits apply, as before.
