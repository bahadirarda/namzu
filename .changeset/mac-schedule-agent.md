---
'@namzu/cli': patch
---

Fixed: on a Mac, scheduled tasks can run while the desktop app is closed. The background service of the packaged app started the app itself instead of the scheduler, and a service that had been turned off could not be turned on again. Turning it off, on again or repairing it now waits until the running scheduler has ended, instead of reporting that it could not be removed or started. Turning it on from a disk image or a just downloaded copy, which is gone later, is now refused with what to do.
