---
'@namzu/sdk': minor
'@namzu/computer-use': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Screen control asks the computer less before it acts. With no Denied apps and one display, a click, scroll, drag, key or typing sends the Mac helper the same requests as before these releases added second displays and denied apps, a shared screen goes out as the captured picture itself, and it no longer turns black while the engine that holds the list starts, restarts or answers late. A Denied apps list made while a screen is shared is picked up when its settings file changes, not by asking twice a second.

The Mac helper now tells its connections about the displays and every change to them; rebuild it to get that, an older one is asked once per connection and again when a picture no longer fits. For host authors (`@namzu/sdk`, additive): `UiSnapshot.bundleName`. On Windows with the pinned driver the list of displays is read behind the start and refreshed in the background, so a display plugged in during a session may be named one screenshot later.
