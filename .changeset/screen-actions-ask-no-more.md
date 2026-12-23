---
'@namzu/sdk': minor
'@namzu/computer-use': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Screen control asks the computer less before it acts. With no Denied apps and one display, a click, scroll, drag, key or typing sends the Mac helper the same requests as before these releases added second displays and denied apps, a shared screen goes out as the captured picture itself, and it no longer turns black while the engine that holds the list starts, restarts or answers late. Only a list that could never be read holds the screen back, until it is read. Desktop keeps the Denied apps list and reads it again only when one of its settings files changes (yours, the project's or the computer's), so a later share asks the engine for nothing. A list made while a screen is shared is picked up that way, not by asking twice a second, and one emptied while a screen is shared brings the picture back at once.

The Mac helper now tells its connections about the displays and every change to them; rebuild it to get that, an older one is asked once and again when a picture no longer fits. For host authors (`@namzu/sdk`, additive): `UiSnapshot.bundleName`. On Windows with the pinned driver the list of displays is read behind the start and refreshed in the background, so a display plugged in during a session may be named one screenshot later.

A listed application is now also recognised by its file name where the system shows a translated one, a picture of one window is thrown away if its application is listed while it is being taken, and a rebuilt Mac helper says when macOS does not list the windows instead of reporting none. `ScreenArea` has an optional `bundleName` (`@namzu/sdk`, additive).
