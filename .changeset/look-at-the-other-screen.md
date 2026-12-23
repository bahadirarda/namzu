---
'@namzu/sdk': minor
'@namzu/computer-use': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Screen control can use a second display on macOS and Windows. A screenshot names the display it shows and lists the others; asking for one by name shows it, and clicks, drags, scrolling and zoom then land on that display until another one is named. With one display nothing changes. Linux screenshots already showed every monitor.

For host authors (`@namzu/sdk`, all additive): `ComputerUseCapabilities.displays`, `ComputerUseHost.listDisplays()`, `DisplayInfo.name`, an optional `display` on screenshot and pointer actions, and a third `display` argument on `captureRegion`.

On Windows with the default driver backend the choice is offered only where the native helper is named (`NAMZU_NATIVE_HELPER`, as the desktop app sets it). On macOS the helper has to be rebuilt to give displays their own names; an older one lists them as "Display 1", "Display 2".
