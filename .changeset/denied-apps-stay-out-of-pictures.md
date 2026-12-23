---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/desktop": patch
"@namzu/cli": patch
---

Applications on the denied list are now kept out of pictures and shared screens, not only out of clicks and typing. While the list is not empty, their windows are black in every picture of the display that `computer_use` takes, no picture of one of their windows is taken at all, and the activity record keeps no screenshot, of the display or of a window (its text entries stay). A window of one of them that keeps moving while a picture is taken gets no picture. In the Desktop app a shared screen is sent as a black picture while one of them is showing on the shared display, and the control bar says which one and why. Once a list with applications in it has been read, the picture is also black while that list cannot be read again. A list that has never been read holds nothing back. An application added to the list, by you or by a project's own settings file, is covered without restarting anything, in Desktop and in an open terminal conversation; so is a window that opens later. With an empty list nothing changes.

Not covered: a screen recording you make yourself in the Desktop app and send still shows these applications. Close them before you record.

One thing to check before upgrading: with a non-empty list, a picture of the whole display is now refused, with the reason, when the computer cannot say where its windows are (for example a `ComputerUseHost` of your own without `listScreenAreas` or `listWindows`). On Linux under Wayland, where window positions are not dependable, the whole picture is black while a listed application has a window that is not minimised.

New: `WindowCaptureOptions.record`, a fourth argument of `ComputerUseHost.freshWindowFrame`, `ComputerUseHost.listScreenAreas` (optional), the `ScreenArea` type, `deniedScreenAreas`, `record: false` on the `screenshot` action, and `createMacScreenAreaReader` in `@namzu/computer-use`. An older installed Mac helper covers ordinary windows only; a newly built one also covers menus, floating panels and tooltips. On Windows, untitled and floating tool windows are covered too (with a native helper only from a newly built one); the PowerShell backend can now picture the screen with a list in place. On X11 a listed window whose position is unknown blanks the whole picture.

A listed application is also recognised by its file name where the system shows a translated one, a picture of one window is thrown away if its application is listed while it is being taken, and a rebuilt Mac helper says when macOS does not list the windows instead of reporting none. `@namzu/sdk` also adds `ScreenArea.bundleName` and `UiSnapshot.bundleName`.
