---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A scheduled run that fails before it does anything is now tried again after 5, 15 and then 30 minutes, when the cause may pass: no sign-in for the provider, a network or provider error, or a tool server that is not there. A run that called any tool, one you started by hand and one with a changed folder or settings are not retried. A waiting retry is dropped when the task's next time comes first, or when the task is switched off or changed.

The run and its retries count as one failure toward the automatic pause, and are told once. History marks the retries and says when the next one was set; the task shows when it will try again, and Run now does not wait for it.
