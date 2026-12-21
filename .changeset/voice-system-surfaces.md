---
"@namzu/cli": patch
"@namzu/desktop": patch
---

With Full access, a live voice session on macOS can now click the menu bar, its icons such as Wi-Fi, the Dock, an open menu, a system panel and a notification, by name or by place. Before this they were answered as "The window changed. Nothing was clicked." The voice model is told to open such an icon and then click the switch from the next picture, instead of handing the request to a longer task. An app denied for computer use stays refused there, also when its icon is in the menu bar or the Dock.

Live clicks also no longer fail while some app in the background holds macOS's secure keyboard input.

When a live key, scroll, click or drag is refused before it is sent, the diagnostic log now also records why, by a code word only.
