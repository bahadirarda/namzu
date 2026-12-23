---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/desktop": patch
"@namzu/cli": patch
---

Applications on the denied list are now kept out of pictures and shared screens, not only out of clicks and typing. While the list is not empty, their windows are black in every picture of the display that `computer_use` takes, and the activity record keeps no copy of such a picture. In the Desktop app a shared screen is sent as a black picture while one of them is showing on the shared display, and the control bar says which one and why. An application added to the list, or a window that opens later, is covered without restarting anything. With an empty list nothing changes.

One thing to check before upgrading: with a non-empty list, a picture of the whole display is now refused, with the reason, when the computer cannot say where its windows are (for example a `ComputerUseHost` of your own without `listScreenAreas` or `listWindows`). On Linux under Wayland, where window positions are not dependable, the whole picture is black while a listed application has a window that is not minimised.

New: `ComputerUseHost.listScreenAreas` (optional), the `ScreenArea` type, `deniedScreenAreas`, `record: false` on the `screenshot` action, and `createMacScreenAreaReader` in `@namzu/computer-use`. An older installed Mac helper covers ordinary windows only; a newly built one also covers menus and floating panels.
