---
'@namzu/sdk': minor
'@namzu/computer-use': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Screen control can use a second display on macOS and Windows. A screenshot names the display it shows and lists the others; asking for one by name shows it, and clicks, drags, scrolling and zoom then land on that display until another one is named. With one display nothing changes. Linux screenshots already showed every monitor.

For host authors (`@namzu/sdk`, all additive): `ComputerUseCapabilities.displays`, `ComputerUseHost.listDisplays()`, `DisplayInfo.name`, an optional `display` on screenshot and pointer actions, and a third `display` argument on `captureRegion`.

On Windows the default driver shows the primary display only, so the others are shown and clicked by the native helper, or by PowerShell without one. A terminal user who has no helper yet gets it downloaded once at the first screenshot, as when the driver is unavailable. On macOS, making another display the primary one during a session no longer leaves clicks on the old display's scale; without the helper the system's display report is now read again at each screenshot, which makes that screenshot slower. On macOS the helper has to be rebuilt to give displays their own names; an older one lists them as "Display 1", "Display 2".
